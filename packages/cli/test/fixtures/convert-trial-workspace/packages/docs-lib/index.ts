/** Another library's `defineI18n`: not typedintl's. */
export function defineI18n<T>(options: { readonly messages: T; readonly load?: () => T }): T {
  return options.messages;
}
