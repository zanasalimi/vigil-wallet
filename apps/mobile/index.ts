// Libraries such as @noble/hashes read globalThis.crypto once, when they load, so the
// getRandomValues polyfill runs before anything else.
import 'react-native-get-random-values';
// The background notification task must be defined before the router starts, because the OS
// launches the bundle without a screen to run it.
import './src/push/wakeTask';
import 'expo-router/entry';
