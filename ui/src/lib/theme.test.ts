import { describe, expect, it, beforeEach, vi } from 'vitest';

vi.mock('./monaco', () => ({
  monaco: {
    editor: {
      defineTheme: vi.fn(),
      setTheme: vi.fn(),
    },
  },
}));

import {
  BUILTIN_THEMES,
  getAllThemes,
  getBuiltinThemes,
  getThemeById,
  getActiveThemeId,
  setActiveThemeId,
  saveOrUpdateCustomTheme,
  deleteCustomTheme,
  validateThemeJson,
  exportThemeJson,
  applyTheme,
  registerEditorThemeApplier,
} from './theme';
import type { ThemeDefinition } from './types';

describe('Theme Engine', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  it('provides built-in themes including dark, light, midnight, dracula, nord, monokai, solarized-light, tokyo-night-light', () => {
    const builtin = getBuiltinThemes();
    expect(builtin.length).toBeGreaterThanOrEqual(8);
    expect(builtin.map((t) => t.id)).toContain('gitma-dark');
    expect(builtin.map((t) => t.id)).toContain('gitma-light');
    expect(builtin.map((t) => t.id)).toContain('dracula');
    expect(builtin.map((t) => t.id)).toContain('nord');
    expect(builtin.map((t) => t.id)).toContain('solarized-light');
    expect(builtin.map((t) => t.id)).toContain('tokyo-night-light');

    const all = getAllThemes();
    expect(all.length).toBeGreaterThanOrEqual(8);
  });

  it('retrieves active theme ID falling back to gitma-dark', () => {
    expect(getActiveThemeId()).toBe('gitma-dark');
    setActiveThemeId('nord');
    expect(getActiveThemeId()).toBe('nord');
  });

  it('validates theme JSON string correctly', () => {
    const validTheme: ThemeDefinition = {
      id: 'custom-ocean',
      name: 'Custom Ocean',
      type: 'dark',
      colors: {
        bg: '#0a192f',
        surface: '#112240',
        raised: '#1d3557',
        border: '#233554',
        text: '#ccd6f6',
        muted: '#8892b0',
        accent: '#64ffda',
        green: '#51cf66',
        red: '#ff6b6b',
        selected: '#233554',
      },
    };

    const validResult = validateThemeJson(JSON.stringify(validTheme));
    expect(validResult.valid).toBe(true);
    expect(validResult.theme).toBeDefined();
    expect(validResult.theme?.name).toBe('Custom Ocean');

    const invalidResult = validateThemeJson(JSON.stringify({ name: 'Incomplete' }));
    expect(invalidResult.valid).toBe(false);
    expect(invalidResult.error).toContain('colors');
  });

  it('saves and deletes custom themes in localStorage', () => {
    const custom: ThemeDefinition = {
      id: 'custom-solarized',
      name: 'Solarized Dark',
      type: 'dark',
      colors: { ...BUILTIN_THEMES[0].colors },
    };

    saveOrUpdateCustomTheme(custom);
    const themes = getAllThemes();
    expect(themes.some((t) => t.id === 'custom-solarized')).toBe(true);

    deleteCustomTheme('custom-solarized');
    const afterDelete = getAllThemes();
    expect(afterDelete.some((t) => t.id === 'custom-solarized')).toBe(false);
  });

  it('exports theme JSON correctly', () => {
    const sample = BUILTIN_THEMES[0];
    const exportedJson = exportThemeJson(sample);
    expect(typeof exportedJson).toBe('string');
    expect(exportedJson).toContain('gitma-dark');

    const validated = validateThemeJson(exportedJson);
    expect(validated.valid).toBe(true);
    expect(validated.theme?.id).toBe('gitma-dark');
  });

  it('applies theme variables to document documentElement', () => {
    const theme = BUILTIN_THEMES[0];
    applyTheme(theme);
    expect(document.documentElement.getAttribute('data-theme')).toBe(theme.id);
    expect(document.documentElement.style.getPropertyValue('--bg')).toBe(theme.colors.bg);
    expect(document.documentElement.style.getPropertyValue('--accent')).toBe(theme.colors.accent);
  });

  it('updates the editor theme after the editor registers', () => {
    const applyEditorTheme = vi.fn();
    registerEditorThemeApplier(applyEditorTheme);
    applyTheme(BUILTIN_THEMES[1]);
    expect(applyEditorTheme).toHaveBeenCalledWith(BUILTIN_THEMES[1]);
  });
});

it('keeps normal Gitma Dark text at 4.5:1 or better on workspace backgrounds', () => {
  const theme = getThemeById('gitma-dark');
  applyTheme(theme);
  const colors = theme.colors;
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map(offset => {
      const c = parseInt(hex.slice(offset, offset + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const hover = document.documentElement.style.getPropertyValue('--surface-hover');
  for (const bg of [colors.bg, colors.surface, colors.raised, colors.selected, hover]) {
    for (const fg of [colors.text, colors.muted, colors.accent, colors.green, colors.red]) {
      const contrast = (luminance(fg) + 0.05) / (luminance(bg) + 0.05);
      expect(contrast, fg + ' on ' + bg).toBeGreaterThanOrEqual(4.5);
    }
  }
});
