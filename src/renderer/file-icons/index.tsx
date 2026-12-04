import { useSyncExternalStore } from 'react';
import { Icon } from '../icons';
import {
  DEFAULTS, LIGHT_DEFAULTS, FILE_EXTENSIONS, FILE_NAMES, FOLDER_NAMES, FOLDER_NAMES_OPEN,
  LIGHT_FILE_EXTENSIONS, LIGHT_FILE_NAMES, LIGHT_FOLDER_NAMES, LIGHT_FOLDER_NAMES_OPEN,
} from './associations.generated';

/**
 * Material Icon Theme (MIT — see MATERIAL_ICONS_LICENSE) file/folder icons.
 * The vendored SVGs are a single sprite of <symbol>s, injected once and drawn
 * with <use href="#mi-name"> — one parse, O(1) per row, cheap for large trees.
 * The sprite is a lazy chunk: it loads on first use (folder open), never at
 * startup, with no network, no extension host and no background service.
 */

export type IconTheme = 'material' | 'minimal';

// --- reactive config (icon theme + light/dark), set once from App ---
let config: { theme: IconTheme; light: boolean } = { theme: 'material', light: false };
const listeners = new Set<() => void>();
function notify() { for (const l of listeners) l(); }
export function setFileIconConfig(theme: IconTheme, light: boolean): void {
  if (config.theme === theme && config.light === light) return;
  config = { theme, light };
  notify();
}
const getConfig = () => config;

// --- lazy sprite injection ---
let spriteState: 'idle' | 'loading' | 'ready' = 'idle';

function ensureSprite(): void {
  if (spriteState !== 'idle' || typeof document === 'undefined') return;
  spriteState = 'loading';
  void import('./sprite.generated').then(({ ICON_SPRITE }) => {
    if (!document.getElementById('material-icon-sprite')) {
      // ICON_SPRITE is a build-time vendored constant (our own generated SVG),
      // not user input. Parse it with DOMParser (no innerHTML) and import the node.
      const parsed = new DOMParser().parseFromString(ICON_SPRITE, 'image/svg+xml').documentElement;
      const node = document.importNode(parsed, true);
      node.id = 'material-icon-sprite';
      (node as unknown as HTMLElement).style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
      document.body.appendChild(node);
    }
    spriteState = 'ready';
    notify();
  }).catch(() => { spriteState = 'idle'; });
}

const subscribe = (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); };
const getReady = () => spriteState === 'ready';

// --- resolution (O(1) map lookups; no allocation on the hot path beyond slicing) ---
function extensionIcon(lowerName: string, light: boolean): string | undefined {
  const exts = light ? LIGHT_FILE_EXTENSIONS : FILE_EXTENSIONS;
  let from = lowerName.indexOf('.');
  // Try the longest multi-part extension first (e.g. "config.js"), then shorter.
  while (from !== -1) {
    const ext = lowerName.slice(from + 1);
    const hit = exts[ext] ?? (light ? FILE_EXTENSIONS[ext] : undefined);
    if (hit) return hit;
    from = lowerName.indexOf('.', from + 1);
  }
  return undefined;
}

export function resolveIconName(name: string, opts: { isFolder: boolean; isOpen?: boolean; light?: boolean }): string {
  const light = Boolean(opts.light);
  const lower = name.toLowerCase();
  if (opts.isFolder) {
    const base = opts.isOpen
      ? (light ? LIGHT_FOLDER_NAMES_OPEN[lower] : undefined) ?? FOLDER_NAMES_OPEN[lower]
      : (light ? LIGHT_FOLDER_NAMES[lower] : undefined) ?? FOLDER_NAMES[lower];
    if (base) return base;
    return opts.isOpen ? (light && LIGHT_DEFAULTS.folderOpen) || DEFAULTS.folderOpen : (light && LIGHT_DEFAULTS.folder) || DEFAULTS.folder;
  }
  const byName = (light ? LIGHT_FILE_NAMES[lower] : undefined) ?? FILE_NAMES[lower];
  if (byName) return byName;
  const byExt = extensionIcon(lower, light);
  if (byExt) return byExt;
  return (light && LIGHT_DEFAULTS.file) || DEFAULTS.file;
}

export function FileIcon({ name, isFolder, isOpen, size = 16, className }: {
  name: string; isFolder: boolean; isOpen?: boolean; size?: number; className?: string;
}) {
  const cfg = useSyncExternalStore(subscribe, getConfig, getConfig);
  const ready = useSyncExternalStore(subscribe, getReady, () => false);
  if (cfg.theme === 'minimal') {
    // The original monochrome set, tinted by CSS (folder accent, .c highlight).
    const minimal = isFolder ? (isOpen ? 'open' : 'folder') : 'file';
    const mcls = isFolder ? 'tree-folder-icon' : /\.c$/i.test(name) ? 'tree-c-icon' : undefined;
    return <Icon name={minimal} size={size - 1} className={[className, mcls].filter(Boolean).join(' ') || undefined}/>;
  }
  ensureSprite();
  const icon = resolveIconName(name, { isFolder, isOpen, light: cfg.light });
  const cls = 'file-icon' + (className ? ' ' + className : '');
  if (!ready) {
    // Neutral placeholder keeps row height/layout stable until the sprite lands.
    return <svg className={cls} width={size} height={size} viewBox="0 0 16 16" aria-hidden="true"/>;
  }
  return <svg className={cls} width={size} height={size} aria-hidden="true"><use href={`#mi-${icon}`}/></svg>;
}
