export const unsupported = (name: string) => async (): Promise<never> => {
  throw new Error(`Not supported in VS Code: ${name}`);
};
