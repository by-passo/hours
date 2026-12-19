import { note } from "@clack/prompts";
import type { Writable } from "node:stream";
import { stripVTControlCharacters, styleText } from "node:util";
import { localExtension, localWorkspace, localWorkspaceOrigins } from "../../../../packages/contracts/local.ts";
import type { App } from "../cli/options.ts";
import type { Backend } from "../runtime/supabase.ts";

type Output = Writable & { columns?: number };

export function summary(apps: App[], backend?: Backend) {
  const links: [string, string][] = [];
  if (apps.includes("web")) {
    links.push(
      ["Workspace", localWorkspace.origin],
      ["Local alias", localWorkspaceOrigins[1]],
      ["MCP", `${localWorkspace.origin}/mcp`],
      ["Sign-in", backend?.env.VITE_LOCAL_AUTH === "1" ? "Email via Mailpit" : "Off · shared local owner"]
    );
  }
  if (apps.includes("extension")) {
    links.push(["WXT dev server", localExtension.origin], ["Load unpacked", "apps/extension/.output/chrome-mv3-dev"]);
  }
  if (backend) {
    links.push(
      ["Supabase API", backend.env.VITE_SUPABASE_URL],
      ["Supabase Studio", backend.studio],
      ["Mailpit", backend.env.VITE_MAILPIT_URL]
    );
  }
  return links.map(([label, value]) => `${label.padEnd(16)}  ${value}`).join("\n");
}

// Child output and progress share one writer. Never redraw over a Clack prompt.
export class DevelopmentView {
  readonly interactive: boolean;
  private readonly output: Output;
  private buffered?: string[];
  private activity?: string[];
  private footer: string[] = [];
  private rows = 0;
  private help = false;

  constructor(interactive: boolean, output: Output = process.stdout) {
    this.interactive = interactive;
    this.output = output;
  }

  write(line: string) {
    const text = stripVTControlCharacters(line);
    if (this.buffered) {
      this.buffered.push(text);
      return;
    }
    this.clear();
    if (this.activity) {
      this.activity.push(text);
      if (this.activity.length > 100) this.activity.shift();
    } else {
      this.output.write(`${text}\n`);
    }
    this.draw();
  }

  urls(apps: App[], backend?: Backend) {
    this.clear();
    const content = summary(apps, backend);
    if (this.interactive) note(content, "Development URLs", { output: this.output });
    else this.write(`Development URLs\n${content}`);
  }

  controls(apps: App[], backend?: Backend) {
    if (!this.interactive) return;
    this.clear();
    const web = apps.includes("web");
    const mode = backend?.env.VITE_LOCAL_AUTH === "1" ? "Email sign-in" : "Local owner";
    const status = web ? `${mode} · ${localWorkspace.origin}` : `WXT · ${localExtension.origin}`;
    const key = (name: string) => styleText(["bold", "cyan"], `[${name}]`);
    this.footer = [`${status}   ${key("h")} ${this.help ? "hide help" : "help"}   ${key("u")} URLs   ${key("q")} stop`];
    if (this.help) {
      this.footer.push(`${key("r")} restart apps   ${key("s")} restart selected`);
      if (web) this.footer.push(`${key("a")} switch between shared owner and email sign-in (restarts web)`);
      this.footer.push(`${key("u")} show development URLs   ${key("q")} or ${key("Ctrl+C")} stop`);
    }
    this.draw();
  }

  toggleHelp() {
    this.help = !this.help;
  }

  hide() {
    this.clear();
    this.footer = [];
  }

  async prompt<T>(read: () => Promise<T>) {
    this.hide();
    this.buffered = [];
    try {
      return await read();
    } finally {
      const logs = this.buffered;
      this.buffered = undefined;
      for (const line of logs) this.write(line);
    }
  }

  async operation<T>(title: string, run: (progress: (message: string) => void) => Promise<T>) {
    this.hide();
    if (this.interactive) this.activity = [];
    const start = Date.now();
    const update = () => {
      this.clear();
      this.footer = [`${title}…  ${Math.floor((Date.now() - start) / 1000)}s`];
      this.draw();
    };
    const progress = (message: string) => {
      title = message;
      if (this.interactive) update();
      else this.write(message);
    };
    progress(title);
    const timer = this.interactive ? setInterval(update, 1000) : undefined;
    try {
      return await run(progress);
    } catch (error) {
      this.clear();
      if (this.activity?.length) this.output.write(this.activity.join("\n") + "\n");
      throw error;
    } finally {
      clearInterval(timer);
      this.activity = undefined;
      this.hide();
    }
  }

  private clear() {
    if (this.rows) this.output.write(`\x1b[${this.rows}A\r\x1b[J`);
    this.rows = 0;
  }

  private draw() {
    const width = Math.max(1, this.output.columns ?? 80);
    const lines = this.activity ? [...this.activity.slice(-3), ...this.footer] : this.footer;
    for (const line of lines) {
      const text = `│  ${line}`;
      this.rows += Math.ceil(stripVTControlCharacters(text).length / width);
      this.output.write(`${text}\n`);
    }
  }
}
