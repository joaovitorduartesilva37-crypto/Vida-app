import { DB } from "./db.js";

// ---------- Utilidades ----------
const $ = (sel) => document.querySelector(sel);
const $toast = $("#toast");

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}
function fmtBRL(n) {
  return (n || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
function fmtDateShort(iso) {
  const [, m, d] = iso.split("-");
  return `${d}/${m}`;
}
function daysAgoISO(n) {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}
function lastNDays(n) {
  return Array.from({ length: n }, (_, i) => daysAgoISO(n - 1 - i));
}
function toast(msg) {
  $toast.textContent = msg;
  $toast.classList.add("show");
  setTimeout(() => $toast.classList.remove("show"), 2200);
}
function avg(arr) {
  if (!arr.length) return 0;
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

const EXPENSE_CATEGORIES = [
  "Alimentação", "Transporte", "Moradia", "Lazer", "Saúde",
  "Educação", "Compras", "Assinaturas", "Outros",
];

const INCOME_CATEGORIES = [
  "Salário", "Freelance", "Investimentos", "Presente", "Reembolso", "Outros",
];

const JOURNAL_TAGS = [
  "Trabalho", "Sono ruim", "Conquista", "Conflito",
  "Ansiedade", "Produtivo", "Gratidão", "Cansaço",
];

// ---------- Navegação ----------
const views = ["home", "finance", "habits", "journal", "panel"];
let currentView = "home";

function goTo(view) {
  currentView = view;
  views.forEach((v) => $(`#view-${v}`).classList.toggle("hidden", v !== view));
  document.querySelectorAll(".tab").forEach((t) =>
    t.classList.toggle("active", t.dataset.view === view)
  );
  if (view === "home") renderHome();
  if (view === "finance") renderFinance();
  if (view === "habits") renderHabits();
  if (view === "journal") renderJournal();
  if (view === "panel") renderPanel();
}
document.querySelectorAll(".tab").forEach((t) =>
  t.addEventListener("click", () => goTo(t.dataset.view))
);

// ---------- Deslizar para trocar de aba ----------
function initSwipeNav() {
  const app = $("#app");
  let startX = 0, startY = 0, tracking = false;

  app.addEventListener("touchstart", (e) => {
    const t = e.target;
    if (t.closest("input, select, textarea, button, .segmented, .tag-chip, .habit-heatmap")) {
      tracking = false;
      return;
    }
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    tracking = true;
  }, { passive: true });

  app.addEventListener("touchend", (e) => {
    if (!tracking) return;
    tracking = false;
    const dx = e.changedTouches[0].clientX - startX;
    const dy = e.changedTouches[0].clientY - startY;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;

    const idx = views.indexOf(currentView);
    if (dx < 0 && idx < views.length - 1) goTo(views[idx + 1]);
    else if (dx > 0 && idx > 0) goTo(views[idx - 1]);
  }, { passive: true });
}

// ---------- Modal de confirmação ----------
function confirmDialog(message) {
  return new Promise((resolve) => {
    const overlay = $("#confirm-modal");
    $("#confirm-message").textContent = message;
    overlay.classList.remove("hidden");

    const cleanup = (result) => {
      overlay.classList.add("hidden");
      okBtn.removeEventListener("click", onOk);
      cancelBtn.removeEventListener("click", onCancel);
      resolve(result);
    };
    const okBtn = $("#confirm-ok");
    const cancelBtn = $("#confirm-cancel");
    const onOk = () => cleanup(true);
    const onCancel = () => cleanup(false);
    okBtn.addEventListener("click", onOk);
    cancelBtn.addEventListener("click", onCancel);
  });
}

// ======================================================
// INÍCIO
// ======================================================
async function renderHome() {
  $("#home-date").textContent = new Date().toLocaleDateString("pt-BR", {
    weekday: "long", day: "numeric", month: "long",
  });

  const txs = await DB.getAll("transactions");
  const balance = txs.reduce((s, t) => s + (t.type === "income" ? t.amount : -t.amount), 0);
  $("#home-balance").textContent = fmtBRL(balance);

  const habits = (await DB.getAll("habits")).filter((h) => h.active !== false);
  const today = todayISO();
  const completions = await DB.getByIndex("habit_completions", "date", today);
  const doneCount = completions.filter((c) => c.completed).length;
  $("#home-habits").textContent = `${doneCount}/${habits.length}`;

  const entries = await DB.getByIndex("journal_entries", "date", today);
  $("#home-journal").textContent = entries.length ? "Registrado ✓" : "Não registrado";

  const recent = txs.sort((a, b) => (b.date + b.id).localeCompare(a.date + a.id)).slice(0, 5);
  const list = $("#home-recent-tx");
  if (!recent.length) {
    list.innerHTML = `<div class="list-empty">Nenhuma transação ainda</div>`;
  } else {
    list.innerHTML = recent.map((t) => `
      <div class="list-item">
        <div class="list-item-main">
          <span class="list-item-title">${t.category}${t.description ? " · " + escapeHTML(t.description) : ""}</span>
          <span class="list-item-sub">${fmtDateShort(t.date)}</span>
        </div>
        <span class="${t.type === "income" ? "amount-income" : "amount-expense"}">
          ${t.type === "income" ? "+" : "-"}${fmtBRL(t.amount)}
        </span>
      </div>
    `).join("");
  }
}

async function deleteTransaction(id) {
  const ok = await confirmDialog("Excluir esta transação? Essa ação não pode ser desfeita.");
  if (!ok) return;
  await DB.delete("transactions", id);
  toast("Transação excluída");
  if (currentView === "home") renderHome();
  if (currentView === "finance") renderFinance();
}

function escapeHTML(s) {
  const d = document.createElement("div");
  d.textContent = s;
  return d.innerHTML;
}

// ======================================================
// FINANÇAS
// ======================================================
let financeType = "expense";

function populateCategorySelect() {
  const catSelect = $("#finance-category");
  const cats = financeType === "income" ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  catSelect.innerHTML = cats.map((c) => `<option value="${c}">${c}</option>`).join("");
}

function initFinanceForm() {
  populateCategorySelect();
  $("#finance-date").value = todayISO();

  document.querySelectorAll("#finance-type .segmented-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      financeType = btn.dataset.type;
      document.querySelectorAll("#finance-type .segmented-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      $("#finance-form").classList.toggle("type-expense", financeType === "expense");
      $("#finance-form").classList.toggle("type-income", financeType === "income");
      populateCategorySelect();
    });
  });
  $("#finance-form").classList.add("type-expense");

  $("#finance-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const amount = parseFloat($("#finance-amount").value);
    if (!amount || amount <= 0) return;
    await DB.add("transactions", {
      date: $("#finance-date").value || todayISO(),
      type: financeType,
      amount,
      category: $("#finance-category").value,
      description: $("#finance-desc").value.trim(),
      created_at: new Date().toISOString(),
    });
    e.target.reset();
    $("#finance-date").value = todayISO();
    toast("Transação adicionada");
    renderFinance();
  });
}

async function renderFinance() {
  const txs = await DB.getAll("transactions");
  const balance = txs.reduce((s, t) => s + (t.type === "income" ? t.amount : -t.amount), 0);
  $("#finance-balance").textContent = fmtBRL(balance);

  const since = daysAgoISO(30);
  const recent = txs.filter((t) => t.date >= since);

  renderCategoryChart(recent.filter((t) => t.type === "expense"));
  renderTrendChart(txs, recent);

  const sorted = [...txs].sort((a, b) => (b.date + b.id).localeCompare(a.date + a.id));
  const list = $("#finance-list");
  if (!sorted.length) {
    list.innerHTML = `<div class="list-empty">Nenhuma transação ainda</div>`;
  } else {
    list.innerHTML = sorted.map((t) => `
      <div class="list-item">
        <div class="list-item-main">
          <span class="list-item-title">${t.category}${t.description ? " · " + escapeHTML(t.description) : ""}</span>
          <span class="list-item-sub">${fmtDateShort(t.date)}</span>
        </div>
        <div class="list-item-right">
          <span class="${t.type === "income" ? "amount-income" : "amount-expense"}">
            ${t.type === "income" ? "+" : "-"}${fmtBRL(t.amount)}
          </span>
          <button class="list-item-del" data-del="${t.id}" aria-label="Excluir">✕</button>
        </div>
      </div>
    `).join("");
    list.querySelectorAll("[data-del]").forEach((el) =>
      el.addEventListener("click", () => deleteTransaction(Number(el.dataset.del)))
    );
  }
}

function renderCategoryChart(expenses) {
  const box = $("#finance-chart-categories");
  if (!expenses.length) {
    box.innerHTML = `<div class="chart-empty">Sem despesas nos últimos 30 dias</div>`;
    return;
  }
  const byCat = {};
  expenses.forEach((t) => (byCat[t.category] = (byCat[t.category] || 0) + t.amount));
  const total = Object.values(byCat).reduce((a, b) => a + b, 0);
  const rows = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const colors = ["#22c55e", "#3b82f6", "#a855f7", "#f59e0b", "#ef4444", "#14b8a6", "#eab308", "#ec4899", "#8b5cf6", "#64748b"];

  box.innerHTML = rows.map(([cat, val], i) => {
    const pct = (val / total) * 100;
    return `
      <div style="margin-bottom:10px">
        <div style="display:flex;justify-content:space-between;font-size:0.8rem;margin-bottom:4px">
          <span>${cat}</span><span style="color:var(--text-dim)">${fmtBRL(val)} · ${pct.toFixed(0)}%</span>
        </div>
        <div style="background:var(--surface-2);border-radius:6px;height:8px;overflow:hidden">
          <div style="width:${pct}%;height:100%;background:${colors[i % colors.length]}"></div>
        </div>
      </div>
    `;
  }).join("");
}

function renderTrendChart(allTxs, _recent) {
  const box = $("#finance-chart-trend");
  const days = lastNDays(30);
  let running = allTxs
    .filter((t) => t.date < days[0])
    .reduce((s, t) => s + (t.type === "income" ? t.amount : -t.amount), 0);

  const points = days.map((d) => {
    const dayTxs = allTxs.filter((t) => t.date === d);
    running += dayTxs.reduce((s, t) => s + (t.type === "income" ? t.amount : -t.amount), 0);
    return running;
  });

  box.innerHTML = svgLine(points, "#22c55e");
}

function svgLine(values, color, height = 90) {
  const w = 300, h = height, pad = 6;
  const min = Math.min(...values, 0);
  const max = Math.max(...values, 0);
  const range = max - min || 1;
  const step = (w - pad * 2) / (values.length - 1 || 1);
  const pts = values.map((v, i) => {
    const x = pad + i * step;
    const y = h - pad - ((v - min) / range) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  const zeroY = h - pad - ((0 - min) / range) * (h - pad * 2);
  return `
    <svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" preserveAspectRatio="none">
      <line x1="0" y1="${zeroY}" x2="${w}" y2="${zeroY}" stroke="#2a2f3d" stroke-width="1" />
      <polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />
    </svg>
  `;
}

// ======================================================
// HÁBITOS
// ======================================================
function initHabitForm() {
  $("#habit-add-btn").addEventListener("click", () => {
    $("#habit-form-wrap").classList.toggle("hidden");
  });
  $("#habit-cancel-btn").addEventListener("click", () => {
    $("#habit-form-wrap").classList.add("hidden");
  });
  $("#habit-save-btn").addEventListener("click", async () => {
    const name = $("#habit-name").value.trim();
    if (!name) return;
    await DB.add("habits", {
      name,
      icon: $("#habit-icon").value.trim() || "✓",
      color: $("#habit-color").value,
      active: true,
      created_at: new Date().toISOString(),
    });
    $("#habit-name").value = "";
    $("#habit-icon").value = "✓";
    $("#habit-form-wrap").classList.add("hidden");
    toast("Hábito criado");
    renderHabits();
  });
}

async function renderHabits() {
  const habits = (await DB.getAll("habits")).filter((h) => h.active !== false);
  const list = $("#habits-list");
  if (!habits.length) {
    list.innerHTML = `<div class="list-empty">Nenhum hábito ainda. Toque em "+" para criar.</div>`;
    return;
  }

  const today = todayISO();
  const days14 = lastNDays(14);

  const rows = await Promise.all(habits.map(async (h) => {
    const comps = await DB.getByIndex("habit_completions", "habit_id", h.id);
    const compByDate = Object.fromEntries(comps.map((c) => [c.date, c.completed]));
    const doneToday = !!compByDate[today];

    // streak (dias consecutivos até hoje)
    let streak = 0;
    for (let i = 0; i < 365; i++) {
      const d = daysAgoISO(i);
      if (compByDate[d]) streak++;
      else break;
    }

    const rate14 = Math.round(
      (days14.filter((d) => compByDate[d]).length / days14.length) * 100
    );

    const heat = days14.map((d) =>
      `<span class="heat-cell" style="background:${compByDate[d] ? h.color : "var(--surface-2)"}"></span>`
    ).join("");

    return `
      <div class="habit-row">
        <button class="habit-check ${doneToday ? "done" : ""}" data-toggle="${h.id}"
          style="background:${doneToday ? h.color : "transparent"}">${h.icon}</button>
        <div class="habit-info">
          <span class="habit-name">${escapeHTML(h.name)}</span>
          <span class="habit-meta">🔥 ${streak}d · ${rate14}% em 14 dias</span>
          <div class="habit-heatmap">${heat}</div>
        </div>
        <button class="habit-del" data-del="${h.id}">✕</button>
      </div>
    `;
  }));

  list.innerHTML = rows.join("");

  list.querySelectorAll("[data-toggle]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const habitId = Number(btn.dataset.toggle);
      const existing = (await DB.getByIndex("habit_completions", "habit_id", habitId))
        .find((c) => c.date === today);
      if (existing) {
        await DB.put("habit_completions", { ...existing, completed: !existing.completed });
      } else {
        await DB.add("habit_completions", { habit_id: habitId, date: today, completed: true });
      }
      renderHabits();
    })
  );

  list.querySelectorAll("[data-del]").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const habit = await DB.get("habits", Number(btn.dataset.del));
      await DB.put("habits", { ...habit, active: false });
      toast("Hábito removido");
      renderHabits();
    })
  );
}

// ======================================================
// DIÁRIO
// ======================================================
let activeTags = new Set();

function initJournalForm() {
  const tagsBox = $("#journal-tags");
  tagsBox.innerHTML = JOURNAL_TAGS.map((t) => `<button type="button" class="tag-chip" data-tag="${t}">${t}</button>`).join("");
  tagsBox.querySelectorAll(".tag-chip").forEach((chip) =>
    chip.addEventListener("click", () => {
      const t = chip.dataset.tag;
      if (activeTags.has(t)) { activeTags.delete(t); chip.classList.remove("active"); }
      else { activeTags.add(t); chip.classList.add("active"); }
    })
  );

  ["mood", "energy", "stress", "sleepq"].forEach((id) => {
    const input = $(`#journal-${id}`);
    input.addEventListener("input", () => {
      $(`#journal-${id}-val`).textContent = input.value;
    });
  });

  $("#journal-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const today = todayISO();
    const existing = (await DB.getByIndex("journal_entries", "date", today))[0];
    const entry = {
      date: today,
      mood: Number($("#journal-mood").value),
      energy_level: Number($("#journal-energy").value),
      stress_level: Number($("#journal-stress").value),
      sleep_quality: Number($("#journal-sleepq").value),
      sleep_hours: parseFloat($("#journal-sleephours").value) || null,
      tags: Array.from(activeTags).join(","),
      notes: $("#journal-notes").value.trim(),
      created_at: existing?.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    if (existing) await DB.put("journal_entries", { ...entry, id: existing.id });
    else await DB.add("journal_entries", entry);
    toast("Diário salvo");
  });
}

async function renderJournal() {
  const today = todayISO();
  $("#journal-date-label").textContent = new Date().toLocaleDateString("pt-BR", {
    weekday: "long", day: "numeric", month: "long",
  });

  const existing = (await DB.getByIndex("journal_entries", "date", today))[0];
  activeTags = new Set(existing?.tags ? existing.tags.split(",").filter(Boolean) : []);
  document.querySelectorAll("#journal-tags .tag-chip").forEach((chip) =>
    chip.classList.toggle("active", activeTags.has(chip.dataset.tag))
  );

  ["mood", "energy", "stress"].forEach((id) => {
    const val = existing ? existing[id === "mood" ? "mood" : id === "energy" ? "energy_level" : "stress_level"] : 3;
    $(`#journal-${id}`).value = val;
    $(`#journal-${id}-val`).textContent = val;
  });
  const sleepq = existing?.sleep_quality ?? 3;
  $("#journal-sleepq").value = sleepq;
  $("#journal-sleepq-val").textContent = sleepq;
  $("#journal-sleephours").value = existing?.sleep_hours ?? "";
  $("#journal-notes").value = existing?.notes ?? "";
}

// ======================================================
// PAINEL (correlações)
// ======================================================
async function renderPanel() {
  const box = $("#panel-content");
  const days = lastNDays(30);
  const txs = await DB.getAll("transactions");
  const entries = await DB.getAll("journal_entries");
  const entryByDate = Object.fromEntries(entries.map((e) => [e.date, e]));

  const recentEntries = entries.filter((e) => days.includes(e.date));

  if (recentEntries.length < 3) {
    box.innerHTML = `<div class="insight-card">Ainda não há dados suficientes para gerar correlações. Registre pelo menos 3 dias no Diário (sono, estresse e marcadores) para desbloquear o Painel.</div>`;
    return;
  }

  const cards = [];

  // 1) Gasto médio em dias de alto estresse vs baixo estresse
  const spendByDate = {};
  txs.filter((t) => t.type === "expense").forEach((t) => {
    spendByDate[t.date] = (spendByDate[t.date] || 0) + t.amount;
  });
  const highStressDays = recentEntries.filter((e) => e.stress_level >= 4).map((e) => e.date);
  const lowStressDays = recentEntries.filter((e) => e.stress_level <= 2).map((e) => e.date);
  const highSpend = avg(highStressDays.map((d) => spendByDate[d] || 0));
  const lowSpend = avg(lowStressDays.map((d) => spendByDate[d] || 0));
  if (highStressDays.length && lowStressDays.length) {
    const diffPct = lowSpend > 0 ? Math.round(((highSpend - lowSpend) / lowSpend) * 100) : null;
    cards.push(`
      <div class="insight-card">
        💰 Nos dias de <b>estresse alto</b> você gastou em média ${fmtBRL(highSpend)},
        contra ${fmtBRL(lowSpend)} nos dias de estresse baixo
        ${diffPct !== null ? `(${diffPct > 0 ? "+" : ""}${diffPct}%).` : "."}
      </div>
    `);
  }

  // 2) Cumprimento de hábitos após sono bom vs sono ruim
  const habits = (await DB.getAll("habits")).filter((h) => h.active !== false);
  if (habits.length) {
    const allComps = await DB.getAll("habit_completions");
    const compByDate = {};
    allComps.forEach((c) => {
      if (!compByDate[c.date]) compByDate[c.date] = [];
      compByDate[c.date].push(c.completed);
    });
    const rateForDay = (d) => {
      const arr = compByDate[d];
      if (!arr || !arr.length) return null;
      return arr.filter(Boolean).length / habits.length;
    };
    const goodSleepDays = recentEntries.filter((e) => e.sleep_quality >= 4).map((e) => e.date);
    const badSleepDays = recentEntries.filter((e) => e.sleep_quality <= 2).map((e) => e.date);
    const goodRates = goodSleepDays.map(rateForDay).filter((r) => r !== null);
    const badRates = badSleepDays.map(rateForDay).filter((r) => r !== null);
    if (goodRates.length && badRates.length) {
      cards.push(`
        <div class="insight-card">
          ✅ Após noites de <b>sono bom</b>, você cumpriu ${Math.round(avg(goodRates) * 100)}% dos hábitos;
          após <b>sono ruim</b>, ${Math.round(avg(badRates) * 100)}%.
        </div>
      `);
    }
  }

  // 3) Marcadores mais frequentes em dias ruins vs bons (por humor)
  const badMoodDays = recentEntries.filter((e) => e.mood <= 2);
  const goodMoodDays = recentEntries.filter((e) => e.mood >= 4);
  const tagFreq = (list) => {
    const freq = {};
    list.forEach((e) => (e.tags || "").split(",").filter(Boolean).forEach((t) => (freq[t] = (freq[t] || 0) + 1)));
    return freq;
  };
  const badFreq = tagFreq(badMoodDays);
  const goodFreq = tagFreq(goodMoodDays);
  const topBad = Object.entries(badFreq).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => t);
  const topGood = Object.entries(goodFreq).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([t]) => t);
  if (topBad.length || topGood.length) {
    cards.push(`
      <div class="insight-card">
        🏷️ Marcadores mais comuns em dias de <b>humor baixo</b>: ${topBad.length ? topBad.join(", ") : "—"}.<br/>
        Em dias de <b>humor alto</b>: ${topGood.length ? topGood.join(", ") : "—"}.
      </div>
    `);
  }

  // 4) Tendência 14 dias: humor, estresse
  const days14 = lastNDays(14);
  const moodPts = days14.map((d) => entryByDate[d]?.mood ?? null);
  const stressPts = days14.map((d) => entryByDate[d]?.stress_level ?? null);
  const hasEnough = moodPts.filter((v) => v !== null).length >= 2;

  box.innerHTML = cards.join("") + (hasEnough ? `
    <h2 class="section-title">Humor vs. estresse (14 dias)</h2>
    <div class="chart-box">
      ${svgDual(moodPts, stressPts, "#f59e0b", "#ef4444")}
      <div style="display:flex;gap:14px;font-size:0.75rem;color:var(--text-dim);margin-top:6px">
        <span>🟠 Humor</span><span>🔴 Estresse</span>
      </div>
    </div>
  ` : "");
}

function svgDual(a, b, colorA, colorB, height = 90) {
  const w = 300, h = height, pad = 8;
  const fill = (arr) => {
    const known = arr.filter((v) => v !== null);
    const fallback = known.length ? avg(known) : 3;
    return arr.map((v) => (v === null ? fallback : v));
  };
  const line = (arr, color) => {
    const vals = fill(arr);
    const step = (w - pad * 2) / (vals.length - 1 || 1);
    const pts = vals.map((v, i) => {
      const x = pad + i * step;
      const y = h - pad - ((v - 1) / 4) * (h - pad * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    }).join(" ");
    return `<polyline points="${pts}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />`;
  };
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" preserveAspectRatio="none">${line(a, colorA)}${line(b, colorB)}</svg>`;
}

// ======================================================
// BACKUP (exportar / importar)
// ======================================================
function initBackup() {
  $("#export-btn").addEventListener("click", async () => {
    const data = await DB.exportAll();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `vida-backup-${todayISO()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast("Backup exportado");
  });

  $("#import-btn").addEventListener("click", () => $("#import-file").click());

  $("#import-file").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;

    const ok = await confirmDialog("Importar vai substituir todos os dados atuais do dispositivo por este arquivo. Continuar?");
    if (!ok) return;

    try {
      const text = await file.text();
      const data = JSON.parse(text);
      await DB.importAll(data);
      toast("Dados importados com sucesso");
      goTo("home");
    } catch (err) {
      toast("Não foi possível ler esse arquivo");
    }
  });
}

// ======================================================
// INIT
// ======================================================
async function init() {
  initFinanceForm();
  initHabitForm();
  initJournalForm();
  initBackup();
  initSwipeNav();
  await renderHome();

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}
init();
