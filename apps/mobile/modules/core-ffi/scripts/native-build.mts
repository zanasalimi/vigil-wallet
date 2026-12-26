/**
 * The arguments that build the native libraries. Development builds use the debug profile;
 * anything that ships passes `--release`.
 */
export function nativeBuildArgs(
  platform: 'android' | 'ios',
  config: string,
  options: readonly string[],
): string[] {
  const unknown = options.filter((option) => option !== '--release');
  if (unknown.length > 0) throw new Error(`unknown option: ${unknown.join(' ')}`);
  return ['build', platform, '--config', config, '--native-bindings', ...options];
}
