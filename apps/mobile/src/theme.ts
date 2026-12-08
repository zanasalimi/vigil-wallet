import type { TextStyle } from 'react-native';

import tokens from '../../../design-system/tokens.json';

type TokenTree = Readonly<Record<string, unknown>>;

const reference = /^\{([^}]+)\}$/;

function lookup(tree: TokenTree, path: string): unknown {
  return path
    .split('.')
    .reduce<unknown>(
      (node, key) =>
        typeof node === 'object' && node !== null ? (node as TokenTree)[key] : undefined,
      tree,
    );
}

/** Resolves a token path to its final value, following `{other.token}` references. */
export function resolveToken(tree: TokenTree, path: string, seen: readonly string[] = []): string {
  if (seen.includes(path)) {
    throw new Error(`Design token reference cycle at ${path}`);
  }
  const node = lookup(tree, path);
  const value =
    typeof node === 'object' && node !== null ? (node as TokenTree)['$value'] : undefined;
  if (typeof value !== 'string') {
    throw new Error(`Unknown design token: ${path}`);
  }
  const target = reference.exec(value)?.[1];
  return target === undefined ? value : resolveToken(tree, target, [...seen, path]);
}

const color = (path: string): string => resolveToken(tokens, `semantic.${path}`);

function pixels(path: string): number {
  const value = resolveToken(tokens, path);
  if (!value.endsWith('px')) {
    throw new Error(`Design token ${path} is not in pixels`);
  }
  return Number(value.slice(0, -2));
}

const fontWeights = [400, 500, 600] as const;

function textStyle(
  name: string,
): Required<Pick<TextStyle, 'fontSize' | 'lineHeight' | 'fontWeight'>> {
  const style = lookup(tokens, `typography.${name}.$value`) as TokenTree | undefined;
  const fontSize = style?.['fontSize'];
  const lineHeight = style?.['lineHeight'];
  const weight = style?.['fontWeight'];
  if (
    typeof fontSize !== 'string' ||
    typeof lineHeight !== 'number' ||
    typeof weight !== 'string'
  ) {
    throw new Error(`Unknown typography token: ${name}`);
  }
  const size = Number(fontSize.replace(/px$/, ''));
  const weightPath = reference.exec(weight)?.[1] ?? '';
  const fontWeight = fontWeights.find(
    (weight) => weight === lookup(tokens, `${weightPath}.$value`),
  );
  if (fontWeight === undefined) {
    throw new Error(`Unsupported font weight in typography token: ${name}`);
  }
  return { fontSize: size, lineHeight: Math.round(size * lineHeight), fontWeight };
}

export const theme = {
  color: {
    canvas: color('background.canvas'),
    surface: color('background.surface-1'),
    hairline: color('border.hairline'),
    textPrimary: color('text.primary'),
    textSecondary: color('text.secondary'),
    safe: color('status.safe'),
    danger: color('status.danger'),
  },
  space: {
    gutter: pixels('space.screen-gutter'),
    sectionGap: pixels('space.section-gap'),
    inline: pixels('space.3'),
    stack: pixels('space.1'),
  },
  radius: { md: pixels('radius.md') },
  size: { rowMin: pixels('size.row-min') },
  type: {
    title: textStyle('title-2'),
    body: textStyle('body'),
    footnote: textStyle('footnote'),
  },
} as const;
