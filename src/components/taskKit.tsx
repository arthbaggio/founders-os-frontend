// O que o quadro de Tarefas, o calendário e o Mission Control dividem: os tipos das
// tarefas e dos agentes, as cores, o mascote e as contas de data.
import { css } from "../css";
import { KindIcon } from "./Icons";
import { BotFace } from "./BotFace";
import { areaAlias } from "../brain/areaStyle";

export type Agent = { key: string; name: string; owns?: string[]; mission: string; openbot: { id: string; name: string; avatar?: { seed: string; hue: number | null } } | null };
export type Routine = { name: string; active: boolean; schedule: any; next: string | null; last: { status: string; at: string; error: string | null } | null };
export type AgentState = { working: boolean; turnStarted: string | null; step: string | null; answer: { text: string; at: string } | null; broken: number; routines: Routine[] };

// A pilha da esquerda (a decidir), as quatro etapas e a pilha da direita (fica para depois).
export type Status = "pilha" | "a-fazer" | "fazendo" | "revisao" | "feito" | "depois";
export type Run = { agentKey: string; agentName: string; agentId: string; status: string; answer: string; error: string | null; at: string };
export type Task = {
  id: string;
  title: string;
  area: string;
  due: string;
  created: string;
  doneAt: string;
  // Quem faz: o nome de um agente do time. Vazio = a própria pessoa.
  agent: string;
  project: string;
  notes: string;
  focus: boolean;
  status: Status;
  // O bloco na agenda: "AAAA-MM-DD HH:MM" e a duração em minutos.
  start: string;
  minutes: number;
  run: Run | null;
};
export type TaskPatch = { title?: string; area?: string; due?: string; project?: string; notes?: string; agent?: string; start?: string; minutes?: number };

export const PANEL = "border-radius: 14px; border: 1px solid oklch(1 0 0 / 10%); background: oklch(0.185 0.008 268 / 88%); backdrop-filter: blur(22px) saturate(1.3); box-shadow: 0 1px 0 oklch(1 0 0 / 5%) inset, 0 16px 40px oklch(0 0 0 / 40%)";
export const LABEL = "font-size: 12px; font-weight: 500; color: oklch(0.74 0.012 268)";
export const MONO = "font-family: 'Geist Mono', ui-monospace, monospace";
export const MUTED = "oklch(0.6 0.012 268)";
export const SOFT = "oklch(0.74 0.012 268)";
export const FAINT = "oklch(0.5 0.012 268)";
export const TEXT = "oklch(0.94 0.006 85)";
export const GOLD = "oklch(0.86 0.12 85)";
export const GREEN = "oklch(0.78 0.14 155)";
export const RED = "oklch(0.76 0.13 25)";
export const BLUE = "oklch(0.76 0.11 245)";
export const NOTE_ICON = "M5 4h10l4 4v12H5zM14 4v5h5M8 13h8M8 17h5";

export const STATUS_INFO: Record<Status, [string, string]> = {
  pilha: ["Pilha", "oklch(0.7 0.012 268)"],
  "a-fazer": ["A fazer", "oklch(0.82 0.01 268)"],
  fazendo: ["Fazendo", BLUE],
  revisao: ["Revisão", GOLD],
  feito: ["Feito", GREEN],
  depois: ["Depois", "oklch(0.6 0.012 268)"],
};

// O agente terminou? (os estados de entrega do OpenBot que não voltam mais)
export const RUN_DONE = ["completed", "failed", "interrupted", "cancelled"];
// A tarefa está com o agente agora: presa em Fazendo até ele entregar.
export const isBusy = (task: Task) => task.status === "fazendo" && !!task.run && !RUN_DONE.includes(task.run.status);
// A última entrega falhou e a tarefa ficou em Fazendo esperando outra tentativa.
export const isStuck = (task: Task) => task.status === "fazendo" && !!task.agent && !!task.run && ["failed", "interrupted", "cancelled"].includes(task.run.status);

export const colorOf = (agent: Agent) => {
  const area = agent.owns?.[0];
  return !area || area === "empresa" ? "oklch(0.94 0.006 85)" : `var(--area-${area})`;
};
const iconOf = (agent: Agent) => {
  const area = agent.owns?.[0] ?? areaAlias(agent.name) ?? "";
  return !area || area === "empresa" ? "company" : area;
};
export const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const plain = (text: string) => text.replace(/```[\s\S]*?```/g, " ").replace(/[#*_`>|]/g, "").replace(/\s+/g, " ").trim();
export const areaColorOf = (area: string) => (area ? `var(--area-${area}, oklch(0.6 0.01 268))` : "oklch(1 0 0 / 18%)");

export function Face({ agent, size, working }: { agent: Agent; size: number; working?: boolean }) {
  return agent.openbot?.avatar ? (
    <BotFace seed={agent.openbot.avatar.seed} hue={agent.openbot.avatar.hue} size={size} mood={working ? "trabalhando" : "calmo"} />
  ) : (
    <span style={css(`display: grid; place-items: center; width: ${size}px; height: ${size}px; border-radius: 99px; border: 1px solid ${colorOf(agent)}; color: ${colorOf(agent)}; opacity: 0.5`)}>
      <KindIcon name={iconOf(agent)} />
    </span>
  );
}

export async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || "Não deu certo"), { data });
  return data;
}

// ---------- Datas ----------
export const pad = (n: number) => String(n).padStart(2, "0");
export const ymdOf = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
export const todayYmd = () => ymdOf(new Date());
export const addDays = (ymd: string, days: number) => {
  const date = new Date(ymd + "T12:00:00");
  date.setDate(date.getDate() + days);
  return ymdOf(date);
};
export const dayShort = (ymd: string) => (ymd ? new Date(ymd + "T12:00:00").toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }) : "");
export const dueLabel = (ymd: string) => {
  const today = todayYmd();
  if (ymd === today) return "Hoje";
  if (ymd === addDays(today, 1)) return "Amanhã";
  if (ymd === addDays(today, -1)) return "Ontem";
  return new Date(ymd + "T12:00:00").toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" });
};
// "2026-11-28 15:00" ↔ milissegundos (hora local).
export const startMs = (start: string) => {
  const [date, time] = start.split(" ");
  const [y, m, d] = date.split("-").map(Number);
  const [h, min] = time.split(":").map(Number);
  return new Date(y, m - 1, d, h, min).getTime();
};
export const startText = (ms: number) => {
  const d = new Date(ms);
  return `${ymdOf(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const clock = (ms: number) => {
  const d = new Date(ms);
  return pad(d.getHours()) + ":" + pad(d.getMinutes());
};
// "Hoje 15:00", "Sex 17:00", "02/12 09:30"
export const slotLabel = (start: string) => {
  if (!start) return "";
  const ms = startMs(start);
  const ymd = start.slice(0, 10);
  const today = todayYmd();
  const time = start.slice(11);
  if (ymd === today) return "Hoje " + time;
  if (ymd === addDays(today, 1)) return "Amanhã " + time;
  const diff = (new Date(ymd + "T12:00:00").getTime() - new Date(today + "T12:00:00").getTime()) / 86400000;
  if (diff > 0 && diff < 7) return cap(new Date(ms).toLocaleDateString("pt-BR", { weekday: "short" }).replace(".", "")) + " " + time;
  return dayShort(ymd) + " " + time;
};
export const hoursText = (minutes: number) => {
  if (minutes < 60) return `${minutes}m`;
  const h = Math.floor(minutes / 60);
  return minutes % 60 ? `${h}h${pad(minutes % 60)}` : `${h}h`;
};
