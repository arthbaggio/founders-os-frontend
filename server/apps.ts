// As aplicações do anel: só o que está de fato conectado. Vêm de dois lugares:
// o `claude mcp list` (que testa cada conector da conta claude.ai, os locais e os de plugin, o
// que leva meio minuto) e os locais da config do Claude Desktop, que o rodar usa. Conector que
// só está liberado na conta, mas pede login ou falha, não entra: o anel mostra o que funciona.
// Cada aplicação leva a silhueta da marca (config/app-icons.json) ou, onde não há, um logo em
// imagem (public/app-logos/<chave>.png|svg|ico ou o da barra, public/logos/<chave>.png|svg).
// O mapa desenha a marca na cor do próprio nó; sem nenhuma das duas, fica a letra.
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { BrainApp } from "./scan";
import { CONECTORES, cleanEnv } from "./runs";

// De quanto em quanto tempo a lista se refaz.
const FRESH = 10 * 60 * 1000;

// "Google Calendar" vira googlecalendar: a chave da silhueta e do logo.
const keyOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
const pretty = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

// Da config do Desktop, só os nomes: o resto (args, env) guarda chaves.
function desktop(): string[] {
  try {
    return Object.keys(JSON.parse(readFileSync(CONECTORES, "utf8")).mcpServers ?? {});
  } catch {
    return [];
  }
}

type Found = { name: string; tag: string };

// O `claude mcp list`: uma linha por conector, "<nome>: <como roda ou url> - <estado>". Só o
// que termina em "Connected" entra; "Needs authentication" e "Failed" ficam de fora.
export function parse(text: string): Found[] {
  const found: Found[] = [];
  for (const line of text.split("\n")) {
    const cut = line.lastIndexOf(" - ");
    const head = line.match(/^(.+?): /);
    if (cut < 0 || !head || !/\bConnected\b/.test(line.slice(cut + 3))) continue;
    let name = head[1].trim();
    let tag = "local";
    if (name.startsWith("claude.ai ")) {
      name = name.slice("claude.ai ".length).trim();
      tag = "claude.ai";
    } else if (name.startsWith("plugin:")) {
      name = name.split(":").pop() ?? name;
      tag = "plugin";
    }
    found.push({ name: tag === "claude.ai" ? name : pretty(name), tag });
  }
  return found;
}

export function appStore(onChange: () => void, appRoot: string) {
  let known: Found[] = [];
  let checkedAt = 0;
  let checking = false;
  const bin = process.env.CLAUDE_BIN || "claude";

  // As silhuetas vetoriais. Vale a chave exata; senão, a maior chave contida no nome
  // ("whatsappbusiness" usa whatsapp).
  let vectors: Record<string, { d: string }> = {};
  try {
    vectors = JSON.parse(readFileSync(join(appRoot, "config", "app-icons.json"), "utf8")).icones ?? {};
  } catch {
    vectors = {};
  }
  const longestFirst = Object.keys(vectors).sort((a, b) => b.length - a.length);
  const iconOf = (key: string): string | undefined => {
    const hit = vectors[key] ? key : longestFirst.find((one) => key.includes(one));
    return hit ? vectors[hit].d : undefined;
  };
  const logoOf = (key: string): string | undefined => {
    for (const ext of ["png", "svg", "ico"]) if (existsSync(join(appRoot, "public", "app-logos", `${key}.${ext}`))) return `/app-logos/${key}.${ext}`;
    for (const ext of ["png", "svg"]) if (existsSync(join(appRoot, "public", "logos", `${key}.${ext}`))) return `/logos/${key}.${ext}`;
    return undefined;
  };

  const refresh = () => {
    checking = true;
    let text = "";
    const proc = spawn(bin, ["mcp", "list"], { cwd: homedir(), env: cleanEnv(), stdio: ["ignore", "pipe", "ignore"] });
    proc.stdout.on("data", (chunk) => (text += chunk));
    const finish = (ok: boolean) => {
      checking = false;
      checkedAt = Date.now();
      if (!ok) return;
      const next = parse(text);
      if (JSON.stringify(next) === JSON.stringify(known)) return;
      known = next;
      onChange();
    };
    proc.on("error", () => finish(false));
    proc.on("close", (code) => finish(code === 0));
  };

  // Devolve o que já se sabe e, se estiver velho, pede a lista de novo.
  const current = (): BrainApp[] => {
    if (!checking && Date.now() - checkedAt > FRESH) refresh();
    const apps = new Map<string, BrainApp>();
    const put = (name: string, desc: string, tag: string) => {
      const key = keyOf(name);
      if (apps.has(key)) return;
      const icon = iconOf(key);
      apps.set(key, { path: "app:" + name, label: name, desc, tag, links: [], ...(icon ? { icon } : { logo: logoOf(key) }) });
    };
    for (const { name, tag } of known) put(name, "Conectado", tag);
    // Locais da config do Claude Desktop que o teste não trouxe: valem pelo nome, sem testar.
    for (const name of desktop()) put(pretty(name), "Local, no Claude Desktop (não testado)", "Claude Desktop");
    return [...apps.values()];
  };

  return { current, refresh };
}
