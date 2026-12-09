export const OUTPUT_ROOT_DEFAULT = "output";

export function getOutputRoot(): string {
  return process.env.OUTPUT_ROOT || OUTPUT_ROOT_DEFAULT;
}
