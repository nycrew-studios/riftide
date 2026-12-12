export function replayGroups(repoRoot: string, files: string[], bundleText: string):
  Generator<{ files: string[]; bundle: string; nativeArgs: string[] }>;
