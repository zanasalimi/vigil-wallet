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

/**
 * The R8 rules a release build needs on top of the generated ones. JNA reads each Structure's
 * field order from a runtime annotation and the uniffi bindings reach their classes by
 * reflection; R8 strips both unless kept, and the app then fails on its first call into the core.
 */
export function withReleaseKeepRules(generated: string, namespace: string): string {
  const keepBindings = `-keep class uniffi.${namespace}.** { *; }`;
  if (generated.includes(keepBindings)) return generated;
  return `${generated.trimEnd()}
-keepattributes RuntimeVisibleAnnotations,AnnotationDefault
-keep class com.sun.jna.** { *; }
-keep class * extends com.sun.jna.** { *; }
${keepBindings}
`;
}
