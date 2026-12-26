import {
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';

interface Entry {
  node: ReactNode;
  onRequestClose: () => void;
}

interface Scope {
  set: (id: string, entry: Entry) => void;
  remove: (id: string) => void;
  subscribe: (listener: () => void) => () => void;
  snapshot: () => readonly (readonly [string, Entry])[];
}

function createScope(): Scope {
  let entries = new Map<string, Entry>();
  let list: readonly (readonly [string, Entry])[] = [];
  const listeners = new Set<() => void>();
  const publish = () => {
    list = [...entries];
    listeners.forEach((listener) => {
      listener();
    });
  };
  return {
    set: (id, entry) => {
      entries = new Map(entries).set(id, entry);
      publish();
    },
    remove: (id) => {
      if (!entries.has(id)) return;
      entries = new Map(entries);
      entries.delete(id);
      publish();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => list,
  };
}

const ScopeContext = createContext<Scope | null>(null);

/**
 * Menus, sheets and dialogs draw inside the app's own view tree instead of in a window of their own.
 * A separate window is created and torn down on every open, which is slow and drops a tap that lands
 * while the last one is closing. A scope is mounted once; its content hides from screen readers
 * while anything is open above it.
 */
export function OverlayProvider({ children }: { children: ReactNode }) {
  const scope = useMemo(createScope, []);
  const entries = useSyncExternalStore(scope.subscribe, scope.snapshot, scope.snapshot);
  const open = entries.length > 0;
  return (
    <ScopeContext.Provider value={scope}>
      {/*
        Not collapsable: a view that only has layout props is flattened away by the native renderer, and
        the accessibility props below make it a real view while an overlay is open. That flip would
        re-create every native view of the screen behind and flash it. */}
      <View
        testID="overlay-content"
        collapsable={false}
        style={styles.fill}
        importantForAccessibility={open ? 'no-hide-descendants' : 'auto'}
        accessibilityElementsHidden={open}
      >
        {children}
      </View>
      {open ? (
        <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
          {entries.map(([id, entry], index) => {
            const top = index === entries.length - 1;
            return (
              <View
                key={id}
                testID="overlay-layer"
                style={StyleSheet.absoluteFill}
                pointerEvents="box-none"
                accessibilityViewIsModal={top}
                importantForAccessibility={top ? 'auto' : 'no-hide-descendants'}
                accessibilityElementsHidden={!top}
                onAccessibilityEscape={entry.onRequestClose}
              >
                {entry.node}
              </View>
            );
          })}
        </View>
      ) : null}
    </ScopeContext.Provider>
  );
}

export interface OverlayProps {
  /** Android Back, and the iOS escape gesture, while this is the top overlay. */
  onRequestClose: () => void;
  children: ReactNode;
}

/**
 * Draws its children above the app, at the root of the nearest provider. Rendered without a provider
 * it fills its parent, which is what a screen under test gets.
 */
export function Overlay({ onRequestClose, children }: OverlayProps) {
  const scope = useContext(ScopeContext);
  const id = useId();
  const close = useRef(onRequestClose);
  close.current = onRequestClose;

  useLayoutEffect(() => {
    scope?.set(id, {
      node: children,
      onRequestClose: () => {
        close.current();
      },
    });
  });
  useEffect(
    () => () => {
      scope?.remove(id);
    },
    [scope, id],
  );
  // Handlers run last-in first-out, so the overlay opened last closes first.
  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      close.current();
      return true;
    });
    return () => {
      subscription.remove();
    };
  }, []);

  if (scope !== null) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ fill: { flex: 1 } });
