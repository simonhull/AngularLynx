// cspell:words ɵɵelement ɵɵrepeater ɵɵelementStart ɵɵdomElement ɵɵdomElementStart
import fs from 'node:fs';
import path from 'node:path';

/**
 * HTML tags that don't work on Lynx, which a build warns about.
 * Key: HTML tag name. Value: the Lynx element to use instead (null = none).
 *
 * The common tags aren't here: the runtime renders each as a Lynx element
 * (`div` as a view, `p` as a text, `img` as an image; see its
 * lynx-document/web-tags.ts), so they need no warning. A test keeps the two
 * apart. These render as a plain `<view>`, with a warning at run time too.
 */
const HTML_ELEMENT_SUGGESTIONS: Record<string, string | null> = {
  // A <details> doesn't open and close on Lynx.
  details: 'view',
  summary: 'text',
  // Text a <view> holds doesn't show, and <pre>'s spaces would collapse.
  pre: 'text',
  legend: 'text',
  caption: 'text',
  // Table elements → <view> (use flex/grid)
  table: 'view',
  thead: 'view',
  tbody: 'view',
  tfoot: 'view',
  tr: 'view',
  td: 'view',
  th: 'view',
  // No Lynx equivalent. (<video> and <canvas> are Lynx elements, and
  // <canvas> is the runtime's, with WebGL2.)
  select: null,
  option: null,
  audio: null,
  iframe: null,
  br: null,
};

/**
 * CSS properties that are not supported in Lynx, with helpful alternatives.
 * Only includes properties that web developers commonly use.
 */
const UNSUPPORTED_CSS: Record<string, string> = {
  float: 'use flex layout',
  clear: 'use flex layout',
  'text-transform': 'not supported in Lynx',
  outline: 'use border instead',
  'outline-width': 'use border instead',
  'outline-style': 'use border instead',
  'outline-color': 'use border instead',
  'outline-offset': 'use border instead',
  'list-style': 'not supported',
  'list-style-type': 'not supported',
  'list-style-position': 'not supported',
  'list-style-image': 'not supported',
  'table-layout': 'use flex/grid layout',
  'border-collapse': 'use flex/grid layout',
  'border-spacing': 'use flex/grid layout',
  'word-spacing': 'not supported',
  resize: 'not supported',
  content: '::before/::after not supported',
  'scroll-behavior': 'not supported',
  'object-fit': 'not supported for images',
  'object-position': 'not supported for images',
  'user-select': 'not supported',
  'will-change': 'not supported',
  'backdrop-filter': 'use filter instead',
  'text-justify': 'not supported',
  'counter-reset': 'CSS counters not supported',
  'counter-increment': 'CSS counters not supported',
  'writing-mode': 'use direction property',
  'text-orientation': 'not supported',
  'column-count': 'multi-column layout not supported',
  'column-width': 'multi-column layout not supported',
  'column-rule': 'multi-column layout not supported',
};

/**
 * Extracts all element tag names from Angular AOT-compiled JS.
 *
 * Handles three patterns:
 * - ɵɵelementStart(idx, "tag") / ɵɵelement(idx, "tag"), and their
 *   ɵɵdomElementStart / ɵɵdomElement forms, which Angular emits instead for a
 *   component that uses no directives (no `imports`)
 * - Chained calls: ɵɵelementStart(0, "view", 1)(2, "list", 3)
 * - ɵɵrepeaterCreate insertion-point optimization (@for with single root element)
 */
const collectElementTags = (code: string): Set<string> => {
  const chainPattern =
    /ɵɵ(?:element|domElement)(?:Start)?\([^)]*\)(?:\([^)]*\))*/g;
  const tagExtractor = /\(\d+,\s*["']([a-z][a-z0-9-]*)["']/g;
  const repeaterPattern =
    /ɵɵrepeaterCreate\(\d+,\s*\w+,\s*\d+,\s*\d+,\s*["']([a-z][a-z0-9-]*)["']/g;

  const tags = new Set<string>();
  let match: RegExpExecArray | null;
  let tagMatch: RegExpExecArray | null;

  for (const chain of code.matchAll(chainPattern)) {
    tagExtractor.lastIndex = 0;
    while ((tagMatch = tagExtractor.exec(chain[0])) !== null) {
      tags.add(tagMatch[1]!);
    }
  }
  while ((match = repeaterPattern.exec(code)) !== null) {
    tags.add(match[1]!);
  }

  return tags;
};

export type LynxDiagnosticCategory =
  | 'html-element'
  | 'structural'
  | 'css'
  // A text capped with text-maxline without an ellipsis (capped-text.ts).
  | 'text'
  // A @for in a <list recycle> left as it is (list-recycle.ts).
  | 'list';

export type LynxDiagnostic = {
  file: string;
  message: string;
  category: LynxDiagnosticCategory;
  /**
   * Whether a stylesheet in the bundle makes the diagnostic moot. The app's
   * global stylesheets aren't known until rspack has built the module graph,
   * so the report checks them (createLynxDiagnosticsReporter).
   */
  excusedByStylesheet?: (css: string) => boolean;
};

/**
 * Scans Angular AOT-compiled output for HTML elements used in templates.
 *
 * Angular's compiler emits ɵɵelementStart(idx, "tag") and ɵɵelement(idx, "tag")
 * for every template element. We regex-match these to detect the HTML tags
 * that fall back to a plain <view> at runtime (HTML_ELEMENT_SUGGESTIONS).
 */
export const scanCompiledOutputForHtmlElements = (
  fileCache: Map<string, string | Uint8Array>,
): LynxDiagnostic[] => {
  const diagnostics: LynxDiagnostic[] = [];

  for (const [file, contents] of fileCache) {
    if (file.includes('node_modules')) continue;

    const code =
      typeof contents === 'string'
        ? contents
        : Buffer.from(contents).toString();

    const tags = collectElementTags(code);
    const fileName = path.relative(process.cwd(), file);

    for (const tag of tags) {
      if (!(tag in HTML_ELEMENT_SUGGESTIONS)) continue;

      const replacement = HTML_ELEMENT_SUGGESTIONS[tag];
      const message =
        replacement !== null
          ? `${fileName}: <${tag}> is not a Lynx element. Use <${replacement}> instead.`
          : `${fileName}: <${tag}> has no Lynx equivalent and will not render correctly.`;

      diagnostics.push({ file, message, category: 'html-element' });
    }
  }

  return diagnostics;
};

/**
 * Scans component source files for patterns that are unsupported in Lynx:
 * - ViewEncapsulation.ShadowDom (silently falls back to None)
 */
export const scanSourcesForUnsupportedPatterns = (
  fileNames: readonly string[],
): LynxDiagnostic[] => {
  const diagnostics: LynxDiagnostic[] = [];

  for (const filePath of fileNames) {
    if (filePath.includes('node_modules')) continue;

    let source: string;
    try {
      source = fs.readFileSync(filePath, 'utf-8');
    } catch {
      continue;
    }

    if (source.includes('ViewEncapsulation.ShadowDom')) {
      const fileName = path.relative(process.cwd(), filePath);
      diagnostics.push({
        file: filePath,
        message: `${fileName}: ViewEncapsulation.ShadowDom is not supported in Lynx (falls back to None). Use Emulated instead.`,
        category: 'structural',
      });
    }
  }

  return diagnostics;
};

/**
 * A component definition one of whose selectors is a `<list>`, which the
 * compiler writes as `selectors: [["list", "attr", ""], …]`: its host is the
 * list its template's items go in.
 */
const LIST_HOST_SELECTOR =
  /selectors:\s*\[\s*(?:\[[^\]]*\]\s*,\s*)*\[\s*["']list["']/;

/**
 * Scans the AOT compiled output for structural issues:
 * - <list-item> used without a <list> parent in the same component, or a
 *   `<list>` host
 *
 * Uses the same ɵɵelementStart/ɵɵelement pattern as HTML element detection
 * to identify element usage in compiled templates.
 */
export const scanCompiledOutputForStructuralIssues = (
  fileCache: Map<string, string | Uint8Array>,
): LynxDiagnostic[] => {
  const diagnostics: LynxDiagnostic[] = [];

  for (const [file, contents] of fileCache) {
    if (file.includes('node_modules')) continue;

    const code =
      typeof contents === 'string'
        ? contents
        : Buffer.from(contents).toString();

    const tags = collectElementTags(code);

    const fileName = path.relative(process.cwd(), file);

    // <list-item> without <list> in the same component, or as its host: a
    // component whose selector is `list[…]` puts its items in itself.
    if (
      tags.has('list-item') &&
      !tags.has('list') &&
      !LIST_HOST_SELECTOR.test(code)
    ) {
      diagnostics.push({
        file,
        message: `${fileName}: <list-item> used without a <list> parent. Wrap list items in a <list> element.`,
        category: 'structural',
      });
    }
  }

  return diagnostics;
};

/**
 * Scans component source files for CSS properties not supported in Lynx.
 *
 * Extracts inline styles from @Component decorators and resolves external
 * styleUrls, then checks each property declaration against the unsupported list.
 */
export const scanSourcesForUnsupportedCss = (
  fileNames: readonly string[],
): LynxDiagnostic[] => {
  const diagnostics: LynxDiagnostic[] = [];

  for (const filePath of fileNames) {
    if (filePath.includes('node_modules')) continue;

    let source: string;
    try {
      source = fs.readFileSync(filePath, 'utf-8');
    } catch {
      continue;
    }

    if (!source.includes('@Component')) continue;

    // Collect all CSS from this component (inline styles + external styleUrls)
    const cssChunks: string[] = [];

    // Extract inline styles: `styles: [\`...\`]`
    const stylesBlockMatch = source.match(/styles\s*:\s*\[([\s\S]*?)\]/);
    if (stylesBlockMatch) {
      for (const m of stylesBlockMatch[1].matchAll(/`([\s\S]*?)`/g)) {
        cssChunks.push(m[1]);
      }
      // Also try quoted strings if no backtick styles found
      if (cssChunks.length === 0) {
        for (const m of stylesBlockMatch[1].matchAll(/(['"])([\s\S]*?)\1/g)) {
          cssChunks.push(m[2]);
        }
      }
    }

    // Resolve external styleUrls
    const styleUrlsMatch = source.match(/styleUrls?\s*:\s*\[([\s\S]*?)\]/);
    if (styleUrlsMatch) {
      for (const m of styleUrlsMatch[1].matchAll(/['"]([^'"]+)['"]/g)) {
        const stylePath = path.resolve(path.dirname(filePath), m[1]);
        try {
          cssChunks.push(fs.readFileSync(stylePath, 'utf-8'));
        } catch {
          // External stylesheet may not exist yet
        }
      }
    }

    // Scan for unsupported CSS properties
    const seen = new Set<string>();
    const fileName = path.relative(process.cwd(), filePath);

    for (const css of cssChunks) {
      // Strip CSS comments before scanning
      const withoutComments = css
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*/g, '');

      // Match CSS property declarations
      const propertyPattern = /(?:^|[{;])\s*([a-z-]+)\s*:/gm;
      let match: RegExpExecArray | null;
      while ((match = propertyPattern.exec(withoutComments)) !== null) {
        const property = match[1];
        if (UNSUPPORTED_CSS[property] && !seen.has(property)) {
          seen.add(property);
          diagnostics.push({
            file: filePath,
            message: `${fileName}: '${property}' — ${UNSUPPORTED_CSS[property]}.`,
            category: 'css',
          });
        }
      }
    }
  }

  return diagnostics;
};

/** A stylesheet's file, as the bundle names it. */
const STYLESHEET = /\.(?:css|scss|sass|less)$/;

/**
 * A module of the bundle, as rspack's `finishModules` hook passes it. Only its
 * file is needed: `nameForCondition()` is the resource path without the query.
 */
export type BundledModule = { nameForCondition(): string | undefined };

/**
 * Holds each Angular compile's Lynx diagnostics until rspack has built the
 * module graph, then reports the ones for files the bundle contains.
 *
 * Angular's program also takes in files reached only for their types, e.g.
 * through `import type { Widget } from '@shared/widgets'`: Angular compiles
 * them (so they're in its output) but the bundle never imports them. A shared
 * library holding web components next to its types would otherwise report
 * those components' `<div>`s, which the app never renders. rspack follows only
 * the imports left after types are removed, so its module graph is the set of
 * files that actually ship.
 *
 * The diagnostics are reported once per Angular compile, as they were before
 * this filter: a rebuild that doesn't recompile (e.g. a global CSS edit)
 * doesn't print them again.
 */
export const createLynxDiagnosticsReporter = () => {
  let pending: LynxDiagnostic[] | undefined;
  return {
    /** Keeps the diagnostics of the Angular compile that just ran. */
    collect(diagnostics: LynxDiagnostic[]): void {
      pending = diagnostics;
    },
    /** Reports the kept diagnostics for the files among `modules`. */
    report(modules: Iterable<BundledModule>): void {
      if (!pending) return;
      const bundledFiles = new Set<string>();
      for (const module of modules) {
        const file = module.nameForCondition();
        if (file) bundledFiles.add(path.normalize(file));
      }
      // Read only if a diagnostic asks, and then once.
      let stylesheets: string[] | undefined;
      const bundledStylesheets = (): string[] =>
        (stylesheets ??= [...bundledFiles]
          .filter((file) => STYLESHEET.test(file))
          .flatMap((file) => {
            try {
              return [fs.readFileSync(file, 'utf-8')];
            } catch {
              return [];
            }
          }));
      reportLynxDiagnostics(
        pending.filter(
          (diagnostic) =>
            bundledFiles.has(path.normalize(diagnostic.file)) &&
            !(
              diagnostic.excusedByStylesheet &&
              bundledStylesheets().some(diagnostic.excusedByStylesheet)
            ),
        ),
      );
      pending = undefined;
    },
  };
};

/**
 * Logs Lynx-specific diagnostics to the console, grouped by category.
 */
export const reportLynxDiagnostics = (diagnostics: LynxDiagnostic[]): void => {
  if (diagnostics.length === 0) return;

  const htmlWarnings = diagnostics.filter((d) => d.category === 'html-element');
  const structuralWarnings = diagnostics.filter(
    (d) => d.category === 'structural',
  );
  const cssWarnings = diagnostics.filter((d) => d.category === 'css');
  const textWarnings = diagnostics.filter((d) => d.category === 'text');
  const listWarnings = diagnostics.filter((d) => d.category === 'list');

  if (htmlWarnings.length > 0) {
    console.warn('[Lynx] HTML elements detected in templates:');
    for (const w of htmlWarnings) {
      console.warn(`  ${w.message}`);
    }
  }

  if (structuralWarnings.length > 0) {
    console.warn('[Lynx] Structural issues:');
    for (const w of structuralWarnings) {
      console.warn(`  ${w.message}`);
    }
  }

  if (cssWarnings.length > 0) {
    console.warn('[Lynx] Unsupported CSS properties:');
    for (const w of cssWarnings) {
      console.warn(`  ${w.message}`);
    }
  }

  if (textWarnings.length > 0) {
    console.warn(
      '[Lynx] Capped text without an ellipsis (text-maxline only sizes the box: Android draws the lines past it over what follows, and iOS cuts them off with no "…"):',
    );
    for (const w of textWarnings) {
      console.warn(`  ${w.message}`);
    }
  }

  if (listWarnings.length > 0) {
    console.warn("[Lynx] Lists that don't recycle their rows:");
    for (const w of listWarnings) {
      console.warn(`  ${w.message}`);
    }
  }
};
