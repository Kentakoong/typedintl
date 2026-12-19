export const icuArguments = (text: string): string[] => text.match(/[{]\w+/gu) ?? [];
