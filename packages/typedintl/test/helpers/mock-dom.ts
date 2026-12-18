/** A minimal in-memory DOM, so react-dom/client and React.act run without jsdom. */

function detachFromParent(node: MockNode): void {
  const parent = node.parentNode;
  if (!parent) return;
  const idx = parent.childNodes.indexOf(node);
  if (idx >= 0) parent.childNodes.splice(idx, 1);
  node.parentNode = null;
}

// Minimal in-memory DOM shim so react-dom/client + React.act work without jsdom.
class MockNode {
  nodeType: number;
  childNodes: MockNode[] = [];
  parentNode: MockNode | null = null;
  constructor(nodeType: number) {
    this.nodeType = nodeType;
  }
  appendChild(child: MockNode): MockNode {
    detachFromParent(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  append(...children: MockNode[]): void {
    for (const child of children) this.insertBefore(child, null);
  }
  insertBefore(child: MockNode, ref: MockNode | null): MockNode {
    detachFromParent(child);
    child.parentNode = this;
    if (!ref) {
      this.childNodes.push(child);
      return child;
    }
    const idx = this.childNodes.indexOf(ref);
    this.childNodes.splice(idx >= 0 ? idx : this.childNodes.length, 0, child);
    return child;
  }
  removeChild(child: MockNode): MockNode {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) this.childNodes.splice(idx, 1);
    child.parentNode = null;
    return child;
  }
  get firstChild(): MockNode | null {
    return this.childNodes[0] ?? null;
  }
  get nextSibling(): MockNode | null {
    if (!this.parentNode) return null;
    const siblings = this.parentNode.childNodes;
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  get textContent(): string {
    if (this instanceof MockText) return this.data;
    return this.childNodes.map((c) => c.textContent).join("");
  }
  set textContent(v: string) {
    this.childNodes = v ? [new MockText(v)] : [];
  }
}

export class MockText extends MockNode {
  data: string;
  readonly nodeName = "#text";
  constructor(data: string) {
    super(3);
    this.data = data;
  }
  get nodeValue(): string {
    return this.data;
  }
  set nodeValue(v: string) {
    this.data = v;
  }
}

class MockComment extends MockNode {
  data: string;
  constructor(data: string) {
    super(8);
    this.data = data;
  }
}

export class MockElement extends MockNode {
  tagName: string;
  attributes: Record<string, string> = {};
  style: Record<string, string> = {};
  constructor(tag: string) {
    super(1);
    this.tagName = tag.toUpperCase();
  }
  get nodeName(): string {
    return this.tagName;
  }
  setAttribute(k: string, v: string): void {
    this.attributes[k] = v;
  }
  removeAttribute(k: string): void {
    delete this.attributes[k];
  }
  addEventListener(): void {}
  removeEventListener(): void {}
  get ownerDocument(): unknown {
    return globalThis.document;
  }
  toHTML(): string {
    const tag = this.tagName.toLowerCase();
    const attrs = Object.entries(this.attributes)
      .map(([k, v]) => ` ${k}="${v}"`)
      .join("");
    const inner = this.childNodes
      .map((c) => {
        if (c instanceof MockElement) return c.toHTML();
        return c instanceof MockText ? c.data : "";
      })
      .join("");
    return `<${tag}${attrs}>${inner}</${tag}>`;
  }
}

class MockIFrameElement extends MockElement {}

export function installMockDom(): {
  container: MockElement;
  cleanup: () => void;
} {
  const g = globalThis as Record<string, unknown>;
  const prev = {
    actEnv: g["IS_REACT_ACT_ENVIRONMENT"],
    document: g["document"],
    window: g["window"],
    Node: g["Node"],
    Element: g["Element"],
    HTMLElement: g["HTMLElement"],
    HTMLIFrameElement: g["HTMLIFrameElement"],
    Text: g["Text"],
  };
  const doc = {
    nodeType: 9,
    activeElement: null,
    defaultView: globalThis,
    createElement: (t: string) => new MockElement(t),
    createElementNS: (_ns: string, t: string) => new MockElement(t),
    createTextNode: (t: string) => new MockText(t),
    createComment: (t: string) => new MockComment(t),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    document: doc,
    window: globalThis,
    Node: MockNode,
    Element: MockElement,
    HTMLElement: MockElement,
    HTMLIFrameElement: MockIFrameElement,
    Text: MockText,
  });
  return {
    container: new MockElement("div"),
    cleanup: () => {
      Object.assign(globalThis, {
        IS_REACT_ACT_ENVIRONMENT: prev.actEnv,
        document: prev.document,
        window: prev.window,
        Node: prev.Node,
        Element: prev.Element,
        HTMLElement: prev.HTMLElement,
        HTMLIFrameElement: prev.HTMLIFrameElement,
        Text: prev.Text,
      });
    },
  };
}

/** `el` as the root container `createRoot` takes. */
export function asRootContainer(el: MockElement): HTMLElement {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- Minimal MockElement test shim for ReactDOM createRoot
  return el as unknown as HTMLElement;
}
