import { monaco } from './monaco';
import { editorBackground, registerEditorThemeApplier } from './theme';
import type { ThemeDefinition } from './types';

export function diffGutterOptions({ original, modified }: monaco.editor.IDiffEditorModel) {
  // In unified mode Monaco places both number columns directly beside each other.
  const digits = String(Math.max(original.getLineCount(), modified.getLineCount())).length;
  return { lineNumbersMinChars: Math.max(3, digits + 1), lineDecorationsWidth: 20 };
}

export function applyMonacoTheme(theme: ThemeDefinition) {
  if (!theme?.colors) return;
  const colors = theme.colors;
  const editor = editorBackground(theme);
  const isLight = theme.type === 'light';
  const name = `gitma-theme-${theme.id}`;

  monaco.editor.defineTheme(name, {
    base: colors.monacoBase ?? (isLight ? 'vs' : 'vs-dark'),
    inherit: true,
    rules: [],
    colors: {
      'editor.background': editor,
      'editor.foreground': colors.text,
      'editorLineNumber.foreground': theme.id === 'gitma-dark' ? '#a1a9b8' : colors.muted,
      'editorLineNumber.activeForeground': colors.accent,
      'editor.selectionBackground': colors.selected,
      'diffEditor.unchangedRegionBackground': colors.surface,
      'diffEditor.unchangedRegionForeground': colors.accent,
      'editorGutter.background': editor,
      'editor.lineHighlightBackground': colors.surface,
      'diffEditor.insertedLineBackground': isLight ? '#2ea04314' : '#2ea04318',
      'diffEditor.removedLineBackground': isLight ? '#cf222e14' : '#f8514918',
      'diffEditor.insertedTextBackground': isLight ? '#2ea04344' : '#2ea04366',
      'diffEditor.removedTextBackground': isLight ? '#cf222e44' : '#f8514955',
      'diffEditor.insertedTextBorder': '#00000000',
      'diffEditor.removedTextBorder': '#00000000',
      'diffEditorGutter.insertedLineBackground': isLight ? '#2ea04320' : '#2ea04328',
      'diffEditorGutter.removedLineBackground': isLight ? '#cf222e20' : '#f8514928',
      'diffEditorOverview.insertedForeground': isLight ? '#2ea04366' : '#2ea04377',
      'diffEditorOverview.removedForeground': isLight ? '#cf222e66' : '#f8514977',
      'diffEditor.diagonalFill': isLight ? '#e1e4e8' : '#1c2024',
      'scrollbarSlider.background': isLight ? '#8c959f66' : '#3b424a',
      'scrollbarSlider.hoverBackground': isLight ? '#8c959f99' : '#4b5563',
      'scrollbarSlider.activeBackground': colors.accent,
      'scrollbar.shadow': '#00000000',
    },
  });
  monaco.editor.setTheme(name);
}

registerEditorThemeApplier(applyMonacoTheme);
