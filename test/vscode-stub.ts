// Minimal stand-in for the `vscode` module, aliased in by scripts/test.mjs. It models only what src/extension uses and records
// what the code under test does (registered commands, hover providers, terminals, messages) so tests can drive and inspect it.
// MarkdownString.appendText escapes like the real one (a simplified character set); anything else in the real API is deliberately absent.

type Handler = (...args: any[]) => any;

export class Uri {
  private constructor(
    readonly scheme: string,
    readonly fsPath: string,
  ) {}
  static file(p: string) {
    return new Uri('file', p);
  }
  static from(c: { scheme: string; path: string }) {
    return new Uri(c.scheme, c.path);
  }
  toString() {
    return `${this.scheme}://${this.fsPath}`;
  }
}

export class RelativePattern {
  constructor(
    readonly base: Uri,
    readonly pattern: string,
  ) {}
}
export class ThemeColor {
  constructor(readonly id: string) {}
}
export class Position {
  constructor(
    readonly line: number,
    readonly character: number,
  ) {}
}
export class Range {
  constructor(
    readonly start: Position,
    readonly end: Position,
  ) {}
}
export class Hover {
  constructor(readonly contents: MarkdownString) {}
}

export class MarkdownString {
  value = '';
  isTrusted?: boolean | { enabledCommands: string[] };
  supportHtml = false;
  appendText(s: string) {
    this.value += s.replace(/[\\`*_{}[\]()#+\-!~<>|]/g, '\\$&');
    return this;
  }
  appendMarkdown(s: string) {
    this.value += s;
    return this;
  }
}

export class EventEmitter<T> {
  private listeners: ((e: T) => void)[] = [];
  event = (l: (e: T) => void) => {
    this.listeners.push(l);
    return { dispose: () => (this.listeners = this.listeners.filter((x) => x !== l)) };
  };
  fire(e: T) {
    this.listeners.forEach((l) => l(e));
  }
  dispose() {
    this.listeners = [];
  }
}

const event = <T>() => {
  const em = new EventEmitter<T>();
  return em;
};

/** Everything the code under test registered or showed. Tests read and reset it. */
export const state = {
  commands: new Map<string, Handler>(),
  hoverProviders: [] as { provideHover(doc: any, pos: Position): any }[],
  terminals: [] as { options: any; shown: boolean }[],
  warnings: [] as { message: string; items: string[] }[],
  warningAnswer: undefined as string | undefined,
  clipboard: '',
  decorations: [] as { type: unknown; options: any[] }[],
  watchers: [] as { pattern: RelativePattern; fire(kind: 'create' | 'change' | 'delete'): void }[],
};
export const reset = () => {
  state.commands.clear();
  state.hoverProviders.length = 0;
  state.terminals.length = 0;
  state.warnings.length = 0;
  state.warningAnswer = undefined;
  state.clipboard = '';
  state.decorations.length = 0;
  state.watchers.length = 0;
  config.values = {};
  workspace.isTrusted = true;
  workspace.workspaceFolders = undefined;
  window.activeTextEditor = undefined;
};

export const config = { values: {} as Record<string, unknown> };

export const events = {
  selection: event<void>(),
  activeEditor: event<void>(),
  document: event<void>(),
  configuration: event<{ affectsConfiguration(s: string): boolean }>(),
};

export const workspace = {
  isTrusted: true,
  workspaceFolders: undefined as { uri: Uri }[] | undefined,
  getConfiguration: (section: string) => ({
    get: <T>(key: string, dflt: T): T => (`${section}.${key}` in config.values ? (config.values[`${section}.${key}`] as T) : dflt),
  }),
  createFileSystemWatcher: (pattern: RelativePattern) => {
    const c = event<void>();
    const ch = event<void>();
    const d = event<void>();
    state.watchers.push({ pattern, fire: (k) => (k === 'create' ? c : k === 'change' ? ch : d).fire() });
    return { onDidCreate: c.event, onDidChange: ch.event, onDidDelete: d.event, dispose() {} };
  },
  onDidChangeTextDocument: events.document.event,
  onDidChangeConfiguration: events.configuration.event,
};

export const window = {
  activeTextEditor: undefined as any,
  createTextEditorDecorationType: () => ({ dispose() {} }),
  onDidChangeTextEditorSelection: events.selection.event,
  onDidChangeActiveTextEditor: events.activeEditor.event,
  showWarningMessage: async (message: string, ...items: string[]) => {
    state.warnings.push({ message, items });
    return state.warningAnswer;
  },
  createTerminal: (options: any) => {
    const t = { options, shown: false };
    state.terminals.push(t);
    return { show: () => (t.shown = true) };
  },
};

export const commands = {
  registerCommand: (id: string, h: Handler) => {
    state.commands.set(id, h);
    return { dispose: () => state.commands.delete(id) };
  },
};
export const languages = {
  registerHoverProvider: (_selector: unknown, p: { provideHover(doc: any, pos: Position): any }) => {
    state.hoverProviders.push(p);
    return { dispose() {} };
  },
};
export const env = {
  language: 'en',
  clipboard: {
    writeText: async (s: string) => {
      state.clipboard = s;
    },
  },
};
export const QuickPickItemKind = { Separator: -1, Default: 0 };
export const extensions = { getExtension: (): unknown => undefined };
