import common from "./common/en";

// The whole English catalogue, for its type.
const messages = { common: { ...common } } as const;

export default messages;
