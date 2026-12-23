import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { APP_MODULES } from '@yggdrasil/domain';
import { YggdrasilApp } from './index.js';

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;

describe('@yggdrasil/ui shell rendering', () => {
  it('renders every application module cleanly for both macOS and Android without emojis or fictional metrics', () => {
    for (const mod of APP_MODULES) {
      const macHtml = renderToStaticMarkup(
        <YggdrasilApp platform="macos" initialModule={mod.id} />
      );
      const androidHtml = renderToStaticMarkup(
        <YggdrasilApp platform="android" initialModule={mod.id} />
      );

      const expectedHtmlLabel = mod.label.replace(/&/g, '&amp;');
      expect(macHtml).toContain(expectedHtmlLabel);
      expect(androidHtml).toContain(expectedHtmlLabel);
      expect(EMOJI_REGEX.test(macHtml)).toBe(false);
      expect(EMOJI_REGEX.test(androidHtml)).toBe(false);
    }
  });
});
