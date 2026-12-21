"""Static runtime of `typedintl gen errors --lang py` (stdlib only, Python 3.11+).

The generator copies the lines between the `typedintl:types` markers (the contract data types)
into every generated module, after its codes and enums, then those between the
`typedintl:runtime` markers unless it runs with --runtime none. The imports and stand-ins
outside the markers only make this file valid on its own, so it can be linted and type-checked
directly; each generated module declares its own imports and defines the real values.
"""

from __future__ import annotations

import contextlib
import dataclasses
import math
import re
import secrets
from collections.abc import Callable, Mapping, Sequence
from datetime import UTC, date, datetime, timedelta
from typing import Final, Literal, TypedDict, TypeVar
from urllib.parse import quote

# Stand-ins for names the generated module defines before the runtime.
CONTRACT_NAME: Final = "example"
TYPE_BASE: Final = "https://example.com/problems/"
CONTRACT_HEADER: Final = "example@1.0.0"
Code = Literal["internal.unexpected"]
_ENUM_VALUES: Final[dict[str, frozenset[str]]] = {}

# typedintl:types:start
@dataclasses.dataclass(frozen=True)
class Deprecation:
    """Deprecation notice of a code."""

    since: str | None = None
    replaced_by: str | None = None
    reason: str | None = None


@dataclasses.dataclass(frozen=True)
class ParamSpec:
    """A param as the registry declares it.

    `name` is its wire name ("" for a list item), `type` its registry type ("string", "enum",
    "list", "object", ...), `enum` the enum of an enum param, `of` the item of a list and
    `fields` the fields of an object (in `Meta.params` order).
    """

    name: str
    type: str
    enum: str | None = None
    optional: bool = False
    of: ParamSpec | None = None
    fields: tuple[ParamSpec, ...] = ()


@dataclasses.dataclass(frozen=True)
class Meta:
    """Registry metadata of one code.

    `params` are its declared params (required ones first, then optional ones, each by wire
    name); `extensions` are its vendor fields (x-*) as JSON values, by name. Read-only: the
    `extensions` mapping is shared with `REGISTRY`, so do not modify it.
    """

    origin: str
    surface: str
    status: int | None = None
    title: str | None = None
    retryable: bool = False
    safe_details: bool = False
    deprecated: Deprecation | None = None
    params: tuple[ParamSpec, ...] = ()
    extensions: Mapping[str, object] = dataclasses.field(default_factory=dict)


class MoneyWire(TypedDict):
    """Wire form of a money param."""

    amountMinor: int
    currency: str
# typedintl:types:end


# typedintl:runtime:start
@dataclasses.dataclass(frozen=True)
class Money:
    """A money param: an integer amount in minor units plus an ISO 4217 currency."""

    amount_minor: int
    currency: str


@dataclasses.dataclass(frozen=True)
class FieldError:
    """A field-level error (errors[] on the wire), built with a generated field_* function."""

    field: str
    code: Code
    params: Mapping[str, object] = dataclasses.field(default_factory=dict)


@dataclasses.dataclass(eq=False)
class Problem(Exception):
    """A typed API error. Build it with a generated constructor, raise it, and turn it into a
    response with problem_response. Status, retryable, title and type come from REGISTRY.
    `params` holds wire values (camelCase names, JSON types); `cause` is logged, never sent."""

    code: Code
    params: Mapping[str, object] = dataclasses.field(default_factory=dict)
    fields: tuple[FieldError, ...] = ()
    detail: str | None = None
    retry_after: int | None = None
    cause: BaseException | None = None

    def __post_init__(self) -> None:
        Exception.__init__(self, self.code)

    def __str__(self) -> str:
        return f"{self.code} ({self.status})"

    @property
    def status(self) -> int:
        """HTTP status of the code (500 for codes outside the registry)."""
        meta = REGISTRY.get(self.code)
        return meta.status if meta is not None and meta.status is not None else 500

    @property
    def retryable(self) -> bool:
        """Whether retrying the same request may succeed."""
        meta = REGISTRY.get(self.code)
        return meta is not None and meta.retryable

    def with_fields(self, *fields: FieldError) -> Problem:
        """A copy with field-level errors appended."""
        return dataclasses.replace(self, fields=(*self.fields, *fields))

    def with_retry_after(self, retry_after: timedelta | int) -> Problem:
        """A copy telling the client to retry after a duration (whole seconds)."""
        return dataclasses.replace(self, retry_after=_duration_seconds(retry_after))

    def with_detail(self, detail: str) -> Problem:
        """A copy carrying server text (sent when non-empty, for safeDetails codes below 500)."""
        return dataclasses.replace(self, detail=detail)

    def with_cause(self, cause: BaseException) -> Problem:
        """A copy wrapping an underlying error (logged through on_internal, never sent)."""
        return dataclasses.replace(self, cause=cause)


_CURRENCY: Final = re.compile("[A-Z]{3}")
_MAX_SAFE_INTEGER: Final = 2**53 - 1
_PROBLEM_JSON: Final = "application/problem+json"
_INTERNAL: Final = "internal.unexpected"
_T = TypeVar("_T")
_S = TypeVar("_S", bound=str)

# Param encoders check the declared type like createProblems does (bool is not an int), so an
# ill-typed value raises TypeError or ValueError instead of shipping.


def _instance(value: object, cls: type[_T], what: str) -> _T:
    """value when it is a cls instance, else TypeError."""
    if not isinstance(value, cls):
        raise TypeError(f"{what} must be {cls.__name__}, not {type(value).__name__}")
    return value


def _encode_integer(value: int) -> int:
    """A safe integer (within 2**53-1); bool is not an integer."""
    if isinstance(value, bool) or not isinstance(value, int):
        raise TypeError(f"integer param {value!r} must be an int")
    if abs(value) > _MAX_SAFE_INTEGER:
        raise ValueError(f"integer param {value} is beyond 2**53-1")
    return value


def _encode_number(value: float) -> float:
    """A finite number. Number params are floats: large integers are sent as floats."""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise TypeError(f"number param {value!r} must be an int or a float")
    if isinstance(value, int) and abs(value) <= _MAX_SAFE_INTEGER:
        return value
    try:
        number = float(value)
    except OverflowError:
        raise ValueError(f"number param {value} is not finite") from None
    if not math.isfinite(number):
        raise ValueError(f"number param {value} is not finite")
    return number


def _encode_string(value: _S) -> _S:
    """A string."""
    if not isinstance(value, str):
        raise TypeError(f"string param {value!r} must be a str")
    return value


def _encode_enum(value: _S, enum: str) -> _S:
    """A value of the registry enum `enum`: an undeclared value is refused before it ships."""
    if _encode_string(value) not in _ENUM_VALUES.get(enum, frozenset()):
        raise ValueError(f"{value!r} is not a value of the {enum} enum")
    return value


def _encode_boolean(value: bool) -> bool:
    """True or False."""
    return _instance(value, bool, "boolean param")


def _items(value: Sequence[_T]) -> list[_T]:
    """The items of a list param: a list or tuple, not a string."""
    if isinstance(value, (str, bytes)) or not isinstance(value, Sequence):
        raise TypeError(f"list param must be a list or tuple, not {type(value).__name__}")
    return list(value)


def _encode_datetime(value: datetime) -> str:
    """RFC 3339 UTC, with milliseconds only when they are not zero. Naive datetimes are refused."""
    value = _instance(value, datetime, "datetime param")
    if value.utcoffset() is None:
        raise ValueError("datetime params must be timezone-aware")
    utc = value.astimezone(UTC)
    text = (
        f"{utc.year:04d}-{utc.month:02d}-{utc.day:02d}"
        f"T{utc.hour:02d}:{utc.minute:02d}:{utc.second:02d}"
    )
    millis = utc.microsecond // 1000
    return f"{text}.{millis:03d}Z" if millis else f"{text}Z"


def _encode_date(value: date) -> str:
    """YYYY-MM-DD (the date part of a datetime)."""
    value = _instance(value, date, "date param")
    day = value.date() if isinstance(value, datetime) else value
    return f"{day.year:04d}-{day.month:02d}-{day.day:02d}"


def _duration_seconds(value: timedelta | int) -> int:
    """Whole seconds of a timedelta or an int (fractions dropped); negative durations are refused."""
    if isinstance(value, timedelta):
        seconds = value // timedelta(seconds=1)
    elif isinstance(value, int) and not isinstance(value, bool):
        seconds = value
    else:
        raise TypeError(f"duration {value!r} must be a timedelta or an int of seconds")
    if seconds < 0:
        raise ValueError(f"duration {value!r} must be a non-negative number of seconds")
    return seconds


def _encode_duration(value: timedelta | int) -> int:
    """Whole seconds, at most 2**53-1."""
    seconds = _duration_seconds(value)
    if seconds > _MAX_SAFE_INTEGER:
        raise ValueError(f"duration {value!r} is beyond 2**53-1 seconds")
    return seconds


def _encode_bytes(value: int) -> int:
    """A non-negative byte count (a safe integer)."""
    if _encode_integer(value) < 0:
        raise ValueError(f"byte count {value!r} must be a non-negative integer")
    return value


def _encode_currency(value: str) -> str:
    """An ISO 4217 code: three upper-case letters."""
    if _CURRENCY.fullmatch(_encode_string(value)) is None:
        raise ValueError(f"currency {value!r} is not an ISO 4217 code")
    return value


def _encode_money(value: Money) -> MoneyWire:
    """{"amountMinor", "currency"} with a safe-integer amount."""
    value = _instance(value, Money, "money param")
    return {
        "amountMinor": _encode_integer(value.amount_minor),
        "currency": _encode_currency(value.currency),
    }


def _wire_value(value: object, path: str) -> object:
    """A JSON-native copy of a wire value; rejects None, non-finite floats and unsafe integers."""
    if value is None:
        raise ValueError(f"{path} is None")
    if isinstance(value, (bool, str)):
        return value
    if isinstance(value, int):
        if abs(value) > _MAX_SAFE_INTEGER:
            raise ValueError(f"{path}: {value} is beyond 2**53-1")
        return value
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError(f"{path}: {value} is not finite")
        return value
    if isinstance(value, Mapping):
        return _wire_params(value, path)
    if isinstance(value, (list, tuple)):
        return [_wire_value(item, f"{path}.{index}") for index, item in enumerate(value)]
    raise TypeError(f"{path}: {type(value).__name__} is not a JSON value")


def _wire_params(params: Mapping[str, object], path: str) -> dict[str, object]:
    out: dict[str, object] = {}
    for key, value in params.items():
        if not isinstance(key, str):
            raise TypeError(f"{path}: param names must be strings")
        out[key] = _wire_value(value, f"{path}.{key}")
    return out


# Standard members: extension members never replace them.
_PROBLEM_MEMBERS: Final = frozenset(
    (
        "type",
        "title",
        "status",
        "instance",
        "code",
        "params",
        "errors",
        "requestId",
        "retryable",
        "retryAfter",
        "detail",
    )
)
_FIELD_MEMBERS: Final = frozenset(("field", "code", "params"))
# The form RFC 9457 section 3.2 recommends for extension member names.
_MEMBER_NAME: Final = re.compile("[A-Za-z][A-Za-z0-9_]{2,}")


class _MembersError(Exception):
    """A members or field_members call failed: the response is sent without extensions."""


@dataclasses.dataclass(frozen=True)
class _Profile:
    """The wire profile options of problem_response."""

    type_base: str
    instance_prefix: str | None
    empty_members: bool
    members: Callable[[Problem], Mapping[str, object] | None] | None
    field_members: Callable[[FieldError], Mapping[str, object] | None] | None


def _member_value(value: object, path: str) -> object:
    """A JSON-native copy of an extension member value (None is null).

    Keys of a mapping are sorted, as Go sends map keys, so nested members match in every language.
    """
    if value is None or isinstance(value, (bool, str)):
        return value
    if isinstance(value, int):
        return value
    if isinstance(value, float):
        if not math.isfinite(value):
            raise ValueError(f"{path}: {value} is not finite")
        return value
    if isinstance(value, Mapping):
        if not all(isinstance(key, str) for key in value):
            raise TypeError(f"{path}: member names must be strings")
        return {key: _member_value(value[key], f"{path}.{key}") for key in sorted(value)}
    if isinstance(value, (list, tuple)):
        return [_member_value(item, f"{path}.{index}") for index, item in enumerate(value)]
    raise TypeError(f"{path}: {type(value).__name__} is not a JSON value")


def _members(
    hook: Callable[[_T], Mapping[str, object] | None] | None,
    arg: _T,
    standard: frozenset[str],
) -> list[tuple[str, object]]:
    """The extension members hook returns for arg, in name order, standard members left out."""
    if hook is None:
        return []
    try:
        values = hook(arg)
        if not isinstance(values, Mapping):
            return []
        names = sorted(
            name
            for name in values
            if isinstance(name, str)
            and name not in standard
            and _MEMBER_NAME.fullmatch(name) is not None
        )
        return [(name, _member_value(values[name], name)) for name in names]
    except Exception as failed:
        raise _MembersError(str(failed)) from failed


def _problem_document(
    problem: Problem, request_id: str | None, profile: _Profile
) -> tuple[int, dict[str, object]]:
    meta = REGISTRY.get(problem.code)
    if meta is None or meta.status is None or not 200 <= meta.status <= 599:
        raise ValueError(f"code {problem.code!r} cannot be sent")
    params = _wire_params(problem.params, problem.code)
    errors: list[dict[str, object]] = []
    for item in problem.fields:
        if item.code not in REGISTRY:
            raise ValueError(f"field {item.field!r} has unknown code {item.code!r}")
        entry: dict[str, object] = {"field": item.field, "code": item.code}
        field_params = _wire_params(item.params, item.code)
        if field_params or profile.empty_members:
            entry["params"] = field_params
        entry.update(_members(profile.field_members, item, _FIELD_MEMBERS))
        errors.append(entry)
    body: dict[str, object] = {
        "type": profile.type_base + problem.code,
        "title": meta.title or problem.code,
        "status": meta.status,
    }
    if not request_id and meta.status >= 500:
        # Every 5xx carries a request id, like internal.unexpected.
        request_id = _new_request_id()
    if request_id:
        body["instance"] = _instance_uri(request_id, profile.instance_prefix)
    body["code"] = problem.code
    if params or profile.empty_members:
        body["params"] = params
    if errors or profile.empty_members:
        body["errors"] = errors
    if request_id:
        body["requestId"] = request_id
    body["retryable"] = meta.retryable
    retry_after = problem.retry_after
    if (
        isinstance(retry_after, int)
        and not isinstance(retry_after, bool)
        and 0 <= retry_after <= _MAX_SAFE_INTEGER
    ):
        body["retryAfter"] = retry_after
    elif profile.empty_members:
        body["retryAfter"] = None
    if meta.safe_details and meta.status < 500 and problem.detail:
        body["detail"] = problem.detail
    body.update(_members(profile.members, problem, _PROBLEM_MEMBERS))
    return meta.status, body


# Kept unencoded besides A-Za-z0-9_.-~ (as encodeURIComponent does).
_URN_SAFE: Final = "!*'()"


def _new_request_id() -> str:
    return f"req_{secrets.token_hex(6)}"


def _instance_uri(request_id: str, prefix: str | None) -> str:
    """prefix followed by the request id, percent-encoded like encodeURIComponent.

    The default prefix, urn:typedintl:<contract>:request:, makes it a valid URN.
    """
    if prefix is None:
        prefix = f"urn:typedintl:{quote(CONTRACT_NAME, safe=_URN_SAFE, errors='replace')}:request:"
    return prefix + quote(request_id, safe=_URN_SAFE, errors="replace")


def _internal_document(
    request_id: str | None, profile: _Profile, *, extend: bool = True
) -> dict[str, object]:
    request_id = request_id or _new_request_id()
    meta = REGISTRY.get(_INTERNAL)
    body: dict[str, object] = {
        "type": profile.type_base + _INTERNAL,
        "title": (meta.title if meta is not None else None) or _INTERNAL,
        "status": 500,
        "instance": _instance_uri(request_id, profile.instance_prefix),
        "code": _INTERNAL,
    }
    if profile.empty_members:
        body["params"] = {}
        body["errors"] = []
    body["requestId"] = request_id
    body["retryable"] = meta is not None and meta.retryable
    if profile.empty_members:
        body["retryAfter"] = None
    if extend:
        with contextlib.suppress(_MembersError):
            body.update(_members(profile.members, Problem(code=_INTERNAL), _PROBLEM_MEMBERS))
    return body


def problem_response(
    error: BaseException,
    *,
    request_id: str | None = None,
    type_base: str = TYPE_BASE,
    on_internal: Callable[[BaseException, str], None] | None = None,
    contract_header: bool = True,
    instance_prefix: str | None = None,
    empty_members: bool = False,
    content_type: str | None = None,
    members: Callable[[Problem], Mapping[str, object] | None] | None = None,
    field_members: Callable[[FieldError], Mapping[str, object] | None] | None = None,
) -> tuple[int, dict[str, str], dict[str, object]]:
    """Status, headers and JSON body of a problem response (profile typedintl-problem/1).

    A Problem is rendered from the registry. Anything else, and a problem whose params are not
    valid wire values, becomes internal.unexpected: the cause goes to on_internal (with the
    request id) and is never sent. 5xx problems pass their cause to on_internal too. Never raises.

    The other options adapt the profile to an established RFC 9457 one, like createProblems
    (TypeScript) and WriteOptions (Go): instance_prefix precedes the request id in instance
    (default urn:typedintl:<contract>:request:); empty_members always sends params ({}), errors
    ([]) and retryAfter (None when unknown), and params on every errors[] entry; content_type
    replaces application/problem+json; members and field_members return extension members of
    the document and of each errors[] entry, sent after the standard members in name order.
    Names that are not 3+ letters, digits and underscores starting with a letter, or that name a
    standard member, are never sent. members is called for internal.unexpected too; a hook that
    raises, or returns a value that is not JSON, makes the response internal.unexpected without
    extensions.
    """
    # Checked up front, so the internal.unexpected fallback is built from valid values only.
    if not isinstance(request_id, str):
        request_id = None
    if not isinstance(type_base, str):
        type_base = TYPE_BASE
    # An empty prefix or content type is unset, as in Go and TypeScript.
    if not isinstance(instance_prefix, str) or not instance_prefix:
        instance_prefix = None
    profile = _Profile(type_base, instance_prefix, empty_members is True, members, field_members)
    cause: BaseException | None = None
    if isinstance(error, Problem):
        try:
            status, body = _problem_document(error, request_id, profile)
            if status >= 500:
                cause = error.cause or error
        except _MembersError as failed:
            failed.__cause__ = error
            status, body = 500, _internal_document(request_id, profile, extend=False)
            cause = failed
        # Anything a Problem's values raise (RecursionError too): never raises.
        except Exception as invalid:  # noqa: BLE001
            invalid.__cause__ = error
            status, body, cause = 500, _internal_document(request_id, profile), invalid
    else:
        status, body, cause = 500, _internal_document(request_id, profile), error
    if cause is not None and on_internal is not None:
        logged_id = body.get("requestId")
        with contextlib.suppress(Exception):  # logging is best effort
            on_internal(cause, logged_id if isinstance(logged_id, str) else "")
    if not isinstance(content_type, str) or not content_type:
        content_type = _PROBLEM_JSON
    headers = {"Content-Type": content_type}
    if contract_header and CONTRACT_HEADER:
        headers["Typedintl-Contract"] = CONTRACT_HEADER
    retry_after = body.get("retryAfter")
    if isinstance(retry_after, int):
        headers["Retry-After"] = str(retry_after)
    return status, headers, body


def to_problem_document(
    error: BaseException,
    *,
    request_id: str | None = None,
    type_base: str = TYPE_BASE,
    on_internal: Callable[[BaseException, str], None] | None = None,
    instance_prefix: str | None = None,
    empty_members: bool = False,
    members: Callable[[Problem], Mapping[str, object] | None] | None = None,
    field_members: Callable[[FieldError], Mapping[str, object] | None] | None = None,
) -> dict[str, object]:
    """The JSON body of problem_response."""
    return problem_response(
        error,
        request_id=request_id,
        type_base=type_base,
        on_internal=on_internal,
        instance_prefix=instance_prefix,
        empty_members=empty_members,
        members=members,
        field_members=field_members,
    )[2]
# typedintl:runtime:end

# Stand-in for the registry the generated module defines after the runtime.
REGISTRY: Final[Mapping[str, Meta]] = {}
