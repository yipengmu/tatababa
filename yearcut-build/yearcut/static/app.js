"use strict";
const $ = (id) => document.getElementById(id);
const escapeHTML = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const icon = (name, size = 16, solid = false) =>
  '<svg width="' +
  size +
  '" height="' +
  size +
  '" viewBox="0 0 24 24" fill="' +
  (solid ? "currentColor" : "none") +
  '" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  paths[name]
    .map(
      ([tag, attrs]) =>
        "<" +
        tag +
        " " +
        Object.entries(attrs)
          .map(([k, v]) => k + '="' + v + '"')
          .join(" ") +
        "/>",
    )
    .join("") +
  "</svg>";
document
  .querySelectorAll("[data-i]")
  .forEach((node) => (node.outerHTML = icon(node.dataset.i)));
const on = (id, fn) => ($(id).onclick = fn);
const options = (values, value) =>
  values
    .map(
      (v) =>
        "<option " +
        (v === value ? "selected" : "") +
        ">" +
        escapeHTML(v) +
        "</option>",
    )
    .join("");
const time = (t) =>
  [Math.floor(t / 60), Math.floor(t % 60)]
    .map((n) => String(n).padStart(2, "0"))
    .join(":");
function windowsBridge(webview) {
  let sequence = 0;
  const pending = new Map();
  webview.addEventListener("message", ({ data }) => {
    const promise = pending.get(data.id);
    if (!promise) return;
    pending.delete(data.id);
    if (data.error) promise.reject(Error(data.error));
    else promise.resolve(data.value);
  });
  return {
    postMessage(message) {
      return new Promise((resolve, reject) => {
        const id = String(++sequence);
        pending.set(id, { resolve, reject });
        webview.postMessage({ ...message, id });
      });
    },
  };
}
const windows = window.chrome?.webview;
const desktop = windows ? windowsBridge(windows) : window.webkit?.messageHandlers?.yearcut;
let processing = false;
function choosePath(id, kind, label) {
  if (!desktop) return;
  const input = $(id);
  const button = document.createElement("button");
  button.className = "sub";
  button.textContent = label;
  button.onclick = async () => {
    const path = await desktop.postMessage({ kind });
    if (path) input.value = path;
  };
  input.closest("label").before(button);
}
if (desktop) {
  window.prepareToQuit = async () => {
    document.activeElement?.blur();
    if (processing) return false;
    await persist();
    return !dirty && !processing;
  };
}
const fileName = (path) => path.split(/[\\/]/).pop();
let project,
  token,
  projects,
  selected,
  review = false,
  original = false,
  tab = "detail",
  clips = [],
  duration = 0,
  pos = 0,
  playing = false,
  clock,
  muted = false,
  zoom = 72,
  wave = [],
  historyStack = [],
  future = [],
  dirty = false,
  chain = Promise.resolve(),
  version = 0,
  saving,
  toastTimer;
const dlg = $("dialog"),
  master = $("master"),
  track = $("track");
function toast(text) {
  clearTimeout(toastTimer);
  $("toast").textContent = text;
  $("toast").hidden = false;
  toastTimer = setTimeout(() => ($("toast").hidden = true), 3800);
}
window.onunhandledrejection = (e) => {
  const msg = e.reason.message || String(e.reason);
  if (dlg.open && $("notice")) $("notice").textContent = msg;
  else toast(msg);
};
async function api(url, body) {
  const res = await fetch(
    url,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-YearCut": token },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  const data = await res.json();
  if (!res.ok) throw Error(data.error);
  return data;
}
const media = (kind, id = "file") =>
  "/media/" + project.id + "/" + kind + "/" + id;
const act = (action, data = {}) =>
  api("/p/" + project.id + "/" + action, {
    ...data,
    revision: project.revision,
  });
const current = () => project.items.find((i) => i.id === selected);
function modal(title, body) {
  pause();
  dlg.innerHTML =
    '<div class="row heading"><h3>' +
    escapeHTML(title) +
    '</h3><div class="grow"></div><button id="close">' +
    icon("X") +
    "</button></div>" +
    body +
    '<p class="error" id="notice"></p>';
  if (!dlg.open) dlg.showModal();
  on("close", () => dlg.close());
}
function checkpoint() {
  historyStack.push(JSON.stringify(project));
  if (historyStack.length > 40) historyStack.shift();
  future = [];
}
function undo(stack, other) {
  if (!stack.length) return;
  other.push(JSON.stringify(project));
  const revision = project.revision,
    oldSong = project.music;
  project = JSON.parse(stack.pop());
  project.revision = revision;
  change();
  if (project.music !== oldSong) persist().then(loadAudio);
}
function persist() {
  clearTimeout(saving);
  if (!dirty) return chain;
  const snapshot = JSON.parse(JSON.stringify(project)),
    v = version;
  chain = chain
    .catch(() => {})
    .then(async () => {
      try {
        const res = await act("save", snapshot);
        project.revision = res.revision;
        if (v === version) {
          dirty = false;
          $("saved").innerHTML = icon("Check", 14) + " 已保存到本机";
        }
      } catch (e) {
        $("saved").textContent = "保存失败";
        throw e;
      }
    });
  return chain;
}
window.onbeforeunload = (e) => {
  if (dirty) {
    e.preventDefault();
    e.returnValue = "";
  }
};
function change(redraw = true) {
  pause();
  original = false;
  version++;
  dirty = true;
  $("saved").textContent = "保存中…";
  clearTimeout(saving);
  saving = setTimeout(persist, 350);
  if (redraw) draw();
  else {
    timeline();
    preview();
    buttons();
  }
}
function buttons() {
  $("undo").disabled = !historyStack.length;
  $("redo").disabled = !future.length;
  $("play").innerHTML = icon(playing ? "Pause" : "Play", 16, true);
  $("mute").innerHTML = icon(muted ? "VolumeX" : "Volume2");
  $("review").classList.toggle("active", review);
  $("edit").classList.toggle("active", !review);
  document.body.classList.toggle("pick", review);
  $("ratio").innerHTML = icon("ScanLine") + (original ? "9:16" : project.ratio);
  $("modes").innerHTML = review
    ? "选片预览"
    : (project.master
        ? '<button id="ref" class="' +
          (original ? "active" : "") +
          '">原片</button>'
        : "") +
      '<button id="cut" class="' +
      (!original ? "active" : "") +
      '">剪辑预览</button>';
  if ($("ref"))
    on("ref", () => {
      pause();
      original = true;
      seek(Math.min(pos, master.duration || 300));
      buttons();
    });
  if ($("cut"))
    on("cut", () => {
      pause();
      original = false;
      seek(pos);
      buttons();
    });
}
async function openProject(id) {
  if (dirty) await persist();
  pause();
  dlg.close();
  project = await api("/p/" + id);
  if (desktop) await api("/recent", { id });
  const url = new URL(location.href);
  if (url.searchParams.has("project")) {
    url.searchParams.set("project", id);
    history.replaceState(null, "", url);
  } else {
    localStorage.setItem("yearcut-project", id);
  }
  selected =
    project.items.find((i) => i.status === "保留")?.id || project.items[0]?.id;
  review = !project.items.some((i) => i.status === "保留");
  original = !!project.master && project.revision === 1;
  pos = 0;
  wave = [];
  historyStack = [];
  future = [];
  tab = "detail";
  $("query").value = "";
  $("filter").innerHTML = options(
    ["全部素材", "保留", "推荐", "待选", "备选", "去掉"],
    review ? "全部素材" : "保留",
  );
  $("project").innerHTML = escapeHTML(project.name) + icon("ChevronDown", 14);
  $("saved").innerHTML = icon("Check", 14) + " 已保存到本机";
  if (project.master) {
    master.src = media("master");
    master.currentTime = 0.62;
  } else master.removeAttribute("src");
  loadAudio();
  draw();
}
function loadAudio() {
  wave = [];
  if (!project.music) {
    track.removeAttribute("src");
    return;
  }
  const id = project.id,
    rev = project.revision;
  track.src = media("music") + "?v=" + rev;
  api(media("wave") + "?v=" + rev)
    .then((a) => {
      if (project.id === id) {
        wave = a;
        paintWave();
      }
    })
    .catch(() => toast("无法读取配乐"));
}
function draw() {
  buttons();
  grid();
  timeline();
  fields();
  preview();
}
function coverage() {
  const kept = project.items.filter((i) => i.status === "保留");
  const months = Array.from(
    { length: 12 },
    (_, n) => project.year + "-" + String(n + 1).padStart(2, "0"),
  );
  $("months").innerHTML = months
    .map((m, n) => {
      const count = kept.filter((x) => x.date.startsWith(m)).length;
      const total = project.items.filter((x) => x.date.startsWith(m)).length;
      return (
        '<button data-month="' +
        m +
        '" class="' +
        (count ? "used " : "") +
        ($("query").value === m ? "active" : "") +
        '" title="' +
        (n + 1) +
        " 月 · 保留 " +
        count +
        " / " +
        total +
        '">' +
        (n + 1) +
        "<small>" +
        (count || "–") +
        "</small></button>"
      );
    })
    .join("");
  $("months").onclick = (e) => {
    const m = e.target.closest("button")?.dataset.month;
    if (!m) return;
    $("query").value = $("query").value === m ? "" : m;
    $("grid").scrollTop = 0;
    grid();
    const first = $("grid").querySelector(".tile");
    if (first) select(first.dataset.id);
  };
}
function grid() {
  const status = $("filter").value,
    query = $("query").value.trim().toLowerCase();
  const items = project.items.filter(
    (i) =>
      (status === "全部素材" || i.status === status) &&
      [i.title, i.location, i.caption, i.note, i.date, ...i.sources]
        .join(" ")
        .toLowerCase()
        .includes(query),
  );
  $("count").textContent = items.length;
  $("summary").innerHTML = review
    ? '<div id="months"></div><div class="row"><button class="sub" id="suggest">' +
      icon("ListFilter") +
      '重新推荐</button><div class="grow"></div><button id="keepAll">保留筛选内推荐 · ' +
      items.filter((i) => i.status === "推荐").length +
      "</button></div>"
    : "";
  if (review) {
    coverage();
    on("suggest", async () => {
      await persist();
      checkpoint();
      project = await act("recommend");
      $("filter").value = "推荐";
      draw();
    });
    on("keepAll", () => {
      checkpoint();
      items
        .filter((i) => i.status === "推荐")
        .forEach((i) => (i.status = "保留"));
      change();
    });
  }
  const groups = new Map();
  for (const i of items) {
    const m = i.date.slice(0, 7);
    if (!groups.has(m)) groups.set(m, []);
    groups.get(m).push(i);
  }
  $("grid").innerHTML =
    [...groups]
      .map(
        ([m, list]) =>
          '<div class="group">' +
          Number(m.slice(-2)) +
          " 月<small>" +
          list.length +
          ' 项</small></div><div class="tiles">' +
          list
            .map(
              (i) =>
                '<button class="tile ' +
                (i.id === selected ? "current " : "") +
                (i.status === "去掉" ? "drop" : "") +
                '" data-id="' +
                i.id +
                '" title="' +
                escapeHTML(i.caption || i.title) +
                '">' +
                (i.path
                  ? '<img loading="lazy" src="' + media("thumb", i.id) + '">'
                  : icon("Type")) +
                (i.status === "保留"
                  ? '<b class="mark">' + icon("Check", 11) + "</b>"
                  : i.status === "推荐"
                    ? '<b class="rec">推荐</b>'
                    : i.status === "备选"
                      ? "<b>" + icon("Bookmark", 12) + "</b>"
                      : "") +
                "<small>" +
                (i.video ? "▶ " : "") +
                Number(i.date.slice(5, 7)) +
                "/" +
                Number(i.date.slice(8)) +
                "</small></button>",
            )
            .join("") +
          "</div>",
      )
      .join("") || '<div class="empty">当前没有匹配的素材</div>';
}
function select(id, jump = true) {
  pause();
  selected = id;
  const clip = clips.find((c) => c.item.id === id);
  if (jump && clip) pos = clip.start + Math.min(0.45, clip.item.duration / 2);
  if (!clip) {
    original = false;
    if (!review) {
      review = true;
      grid();
    }
  }
  if (original) master.currentTime = pos;
  if (tab !== "detail") tab = "detail";
  buttons();
  fields();
  preview();
  highlight();
}
function highlight() {
  document
    .querySelectorAll(".current")
    .forEach((el) => el.classList.remove("current"));
  document
    .querySelectorAll('[data-id="' + selected + '"]')
    .forEach((el) => el.classList.add("current"));
  cursor();
}
function mark(status) {
  if (!current()) return;
  const visible = [...document.querySelectorAll(".tile")].map(
    (el) => el.dataset.id,
  );
  const n = visible.indexOf(selected);
  checkpoint();
  current().status = status;
  if (review && n >= 0 && visible[n + 1]) selected = visible[n + 1];
  if (!review && status !== "保留")
    selected =
      clips.find((c) => c.item.id !== selected && c.start >= pos)?.item.id ||
      project.items.find((i) => i.status === "保留")?.id;
  change();
  if (selected && clips.some((c) => c.item.id === selected)) select(selected);
  document.querySelector(".tile.current")?.scrollIntoView({ block: "nearest" });
}
function fields() {
  for (let name of ["detail", "sound", "settings"])
    $(name).classList.toggle("active", tab === name);
  const i = current();
  const f = $("fields");
  if (tab === "settings") {
    f.innerHTML =
      '<h4>画面设置</h4><div class="row gap"><label>画幅<select id="format">' +
      options(["9:16", "16:9"], project.ratio) +
      '</select></label><label>版式<select id="style">' +
      options(["纪实", "纯影像"], project.style) +
      '</select></label></div><label>年度总结<textarea rows="7" id="story" placeholder="写下想找的事件、地点和人物">' +
      escapeHTML(project.summary) +
      '</textarea></label><p class="muted">选片时会优先推荐相册文字中提到的年度事件。</p><button id="sort" class="sub">按日期重新排序</button>';
    for (const [id, key] of [
      ["format", "ratio"],
      ["style", "style"],
      ["story", "summary"],
    ])
      $(id).onchange = (e) => {
        checkpoint();
        project[key] = e.target.value;
        change(false);
      };
    on("sort", () => {
      checkpoint();
      project.items.sort((a, b) => a.date.localeCompare(b.date));
      change();
    });
    return;
  }
  if (tab === "sound") {
    f.innerHTML =
      '<h4>背景音乐</h4><label>本机音频或视频路径<input id="song" value="' +
      escapeHTML(project.music) +
      '" placeholder="粘贴本地文件路径"></label><button class="sub" id="applySong">应用配乐</button><button id="clearSong">移除</button><div class="rule"></div><label>音量 <output id="volVal">' +
      project.volume +
      '%</output><input id="vol" type="range" value="' +
      project.volume +
      '"></label><p class="muted">音乐从片头播放，超出成片的部分会截断，较短的部分以静音补齐。</p>';
    async function music(path) {
      await persist();
      const result = await act("save", { ...project, music: path });
      checkpoint();
      project.revision = result.revision;
      project.music = path;
      loadAudio();
      change();
    }
    choosePath("song", "audio", "选择配乐文件…");
    on("applySong", () => music($("song").value.trim()));
    on("clearSong", () => music(""));
    $("vol").oninput = (e) => {
      $("volVal").textContent = e.target.value + "%";
      track.volume = e.target.value / 100;
    };
    $("vol").onchange = (e) => {
      checkpoint();
      project.volume = Number(e.target.value);
      change(false);
    };
    return;
  }
  if (!i) {
    f.innerHTML = '<div class="empty">导入照片后，选择一个镜头</div>';
    return;
  }
  const name = fileName(i.path) || "章节转场";
  f.innerHTML =
    '<div class="row meta">' +
    (i.path ? '<img src="' + media("thumb", i.id) + '">' : "") +
    '<div><span title="' +
    escapeHTML(name) +
    '">' +
    escapeHTML(name) +
    "</span><small>" +
    escapeHTML(i.sources.join(" · ")) +
    "　" +
    i.date +
    '</small></div></div><div class="choices">' +
    ["保留", "备选", "去掉"]
      .map(
        (s, j) =>
          '<button data-status="' +
          s +
          '" class="' +
          (s === i.status ? "active" : "") +
          '">' +
          icon(["Check", "Bookmark", "X"][j], 14) +
          s +
          "</button>",
      )
      .join("") +
    "</div>" +
    (i.reason ? '<p class="muted">' + escapeHTML(i.reason) + "</p>" : "") +
    '<div class="rule"></div>' +
    ["title", "caption", "location"]
      .map(
        (k, n) =>
          "<label>" +
          ["章节标题", "画面字幕", "地点"][n] +
          (n === 1
            ? '<textarea rows="2" data-field="caption">' +
              escapeHTML(i[k]) +
              "</textarea>"
            : '<input data-field="' +
              k +
              '" value="' +
              escapeHTML(i[k]) +
              '">') +
          "</label>",
      )
      .join("") +
    '<div class="row gap"><label>时长（秒）<input data-field="duration" type="number" min=".4" max="600" step=".1" value="' +
    Number(i.duration.toFixed(2)) +
    '"></label><label>转场<select data-field="transition">' +
    options(["淡入", "直切"], i.transition) +
    "</select></label></div><label>日期 · " +
    escapeHTML(i.origin) +
    '<input data-field="date" type="date" value="' +
    i.date +
    '"></label><label>相册原文与备注<textarea data-field="note">' +
    escapeHTML(i.note) +
    "</textarea></label>";
  f.querySelectorAll("[data-status]").forEach(
    (b) => (b.onclick = () => mark(b.dataset.status)),
  );
  f.querySelectorAll("[data-field]").forEach((el) => {
    el.onfocus = () => checkpoint();
    el.oninput = () => {
      const k = el.dataset.field;
      if (k === "date" && !el.value) return;
      if (k === "duration" && (+el.value < 0.4 || +el.value > 600)) return;
      i[k] = k === "duration" ? Number(el.value) : el.value;
      change(false);
    };
    el.onchange = () => grid();
  });
}
function timeline() {
  duration = 0;
  clips = project.items
    .filter((i) => i.status === "保留")
    .map((item) => {
      const start = duration;
      duration += item.duration;
      return { item, start, end: duration };
    });
  $("total").textContent = clips.length + " 个镜头  ·  " + time(duration);
  const width = Math.max(duration * zoom, $("scroll").clientWidth - 16);
  const strip = $("strip");
  strip.style.width = width + "px";
  const tick = [1, 2, 5, 10, 30, 60, 120, 300, 600, 1800].find(
    (t) => t * zoom >= 64,
  );
  let ticks = "";
  for (let i = 0; i < width / zoom; i += tick)
    ticks += '<time style="left:' + i * zoom + 'px">' + time(i) + "</time>";
  let pics = "",
    labels = "";
  for (const { item: i } of clips) {
    const style = "width:" + i.duration * zoom + "px;";
    pics +=
      '<button draggable="true" class="clip ' +
      (selected === i.id ? "current" : "") +
      '" data-id="' +
      i.id +
      '" style="' +
      style +
      (i.path ? "background-image:url(" + media("thumb", i.id) + ")" : "") +
      '">' +
      (i.duration * zoom > 42
        ? "<span>" + i.duration.toFixed(1) + "s</span>"
        : "") +
      "</button>";
    labels +=
      '<button class="cap" data-id="' +
      i.id +
      '" style="' +
      style +
      '">' +
      escapeHTML(i.caption || i.title) +
      "</button>";
  }
  strip.innerHTML =
    '<div class="ruler" style="--tick:' +
    (tick * zoom) / 5 +
    'px">' +
    ticks +
    '</div><div class="lane">' +
    pics +
    '</div><div class="lane">' +
    labels +
    '</div><button id="wave"></button><div id="needle"></div>';
  on("wave", () => {
    tab = "sound";
    fields();
  });
  paintWave();
  cursor();
}
function paintWave() {
  const el = $("wave");
  if (!el) return;
  const w = Math.min(20000, Math.max(5, Math.round(duration * zoom)));
  el.style.width = duration * zoom + "px";
  el.innerHTML =
    '<canvas height="36" width="' +
    w +
    '" style="width:100%"></canvas><span>' +
    escapeHTML(fileName(project.music) || "＋ 添加配乐") +
    "</span>";
  const c = el.firstChild.getContext("2d");
  c.fillStyle = "#48a18b";
  for (let x = 0; x < w; x += 3) {
    let h = (wave[Math.floor((x / w) * wave.length)] || 0) * 34;
    c.fillRect(x, 18 - h / 2, 2, h);
  }
}
function cursor() {
  $("timer").innerHTML =
    '<span style="color:#ff926d">' +
    time(pos) +
    "</span><small> / " +
    time(duration) +
    "</small>";
  const x = pos * zoom,
    sc = $("scroll");
  if ($("needle")) $("needle").style.left = x + "px";
  if (x > sc.scrollLeft + sc.clientWidth - 30 || x < sc.scrollLeft)
    sc.scrollLeft = Math.max(0, x - 80);
}
function preview() {
  const i = current();
  const ref = original && !review && project.master;
  master.hidden = !ref;
  $("draft").hidden = !!ref;
  $("canvas").classList.toggle("wide", !ref && project.ratio === "16:9");
  if (!ref) {
    const draft = $("draft");
    const src = i?.path ? media("thumb", i.id) : "";
    const visual =
      i?.video && !review
        ? '<video id="movie" class="visual" playsinline muted src="' +
          media("clip", i.id) +
          '"></video>'
        : src
          ? '<img class="visual" src="' + src + '">'
          : "";
    const line = (at, text, size, white = false) =>
      '<span style="top:' +
      at +
      "%;font-size:min(" +
      size / 7.2 +
      "cqmin," +
      92 / Math.max(1, text.length) +
      "cqw);color:" +
      (white ? "white" : "#ffdc9a") +
      '">' +
      escapeHTML(text) +
      "</span>";
    draft.innerHTML = !i
      ? '<div class="welcome"><div>' +
        icon("Images", 40) +
        "<h3>" +
        (project.items.length ? "还没有保留的镜头" : "从第一组照片开始") +
        '</h3><button id="begin" class="sub">' +
        (project.items.length ? "进入选片" : "导入素材") +
        "</button></div></div>"
      : !i.path
        ? line(45, i.title, 46, true) + line(58, i.caption, 28)
        : review
          ? '<img src="' + src + '">'
          : '<div class="blur" style="background-image:url(' +
            src +
            ')"></div>' +
            visual +
            (project.style === "纯影像"
              ? ""
              : line(4.5, i.date.slice(0, 7).replace("-", " / "), 20) +
                line(10.5, i.title, 32, true) +
                line(89.2, i.caption.replace(/。$/, ""), 26, true) +
                line(95.4, i.location, 21));
  }
  if ($("begin"))
    on("begin", () =>
      project.items.length ? switchMode(true) : $("import").click(),
    );
  cursor();
}
function pause() {
  playing = false;
  for (const m of [master, track, $("movie")]) if (m) m.pause();
  $("play").innerHTML = icon("Play", 16, true);
}
function seek(t) {
  pos = Math.max(0, Math.min(duration, t));
  const clip = clips.find((c) => c.end > pos) || clips.at(-1);
  if (clip && selected !== clip.item.id) {
    const old =
      playing && !original && clip.item.transition === "淡入"
        ? $("draft").cloneNode(true)
        : null;
    selected = clip.item.id;
    fields();
    preview();
    highlight();
    if (old) {
      old.removeAttribute("id");
      old.className = "outgoing draft";
      old.querySelectorAll("[id]").forEach((n) => n.removeAttribute("id"));
      $("canvas").append(old);
      old
        .animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240 })
        .finished.then(() => old.remove());
    }
  }
  if (!playing && original) master.currentTime = pos;
  if ($("movie") && clip) {
    const movie = $("movie");
    if (!playing || movie.paused) movie.currentTime = pos - clip.start;
    if (playing && movie.paused && !movie.ended) movie.play().catch(() => {});
  }
  cursor();
}
function play() {
  if (review) return;
  if (playing) return pause();
  if (!clips.length) return toast("请先保留镜头");
  if (pos >= duration - 0.02) pos = 0;
  seek(pos);
  playing = true;
  clock = performance.now() - pos * 1000;
  buttons();
  const audio = original ? master : track;
  audio.muted = muted;
  if (original || project.music) {
    audio.currentTime = pos;
    audio.volume = original ? 1 : project.volume / 100;
    audio.play().catch((e) => {
      if (e.name !== "AbortError") {
        pause();
        toast("媒体播放失败，请检查素材");
      }
    });
  }
  function tick() {
    if (!playing) return;
    const t = original
      ? master.currentTime
      : (performance.now() - clock) / 1000;
    seek(t);
    if (t >= duration - 0.01 || (original && master.ended)) {
      pause();
      return;
    }
    requestAnimationFrame(tick);
  }
  tick();
}
function step(dir) {
  const list = review
    ? Array.from(document.querySelectorAll(".tile")).map((el) => el.dataset.id)
    : clips.map((c) => c.item.id);
  const id = list[list.indexOf(selected) + dir];
  if (id) {
    select(id);
    document
      .querySelector(".tile.current")
      ?.scrollIntoView({ block: "nearest" });
  }
}
function switchMode(pick) {
  pause();
  review = pick;
  $("filter").value = pick ? "全部素材" : "保留";
  $("query").value = "";
  if (pick) original = false;
  if (!pick && clips.length && !clips.some((c) => c.item.id === selected)) {
    selected = clips[0].item.id;
    pos = 0;
  }
  draw();
}
function scale(n) {
  zoom = Math.max(0.1, Math.min(140, n));
  $("zoom").value = zoom;
  timeline();
}
on("undo", () => undo(historyStack, future));
on("redo", () => undo(future, historyStack));
on("edit", () => switchMode(false));
on("review", () => switchMode(true));
on("play", play);
on("mute", () => {
  muted = !muted;
  master.muted = track.muted = muted;
  buttons();
});
on("next", () => step(1));
on("back", () => step(-1));
on("ratio", () => {
  checkpoint();
  project.ratio = project.ratio === "9:16" ? "16:9" : "9:16";
  change();
});
on("expand", () =>
  document.fullscreenElement
    ? document.exitFullscreen()
    : $("stage").requestFullscreen(),
);
on("zoomin", () => scale(zoom + 12));
on("zoomout", () => scale(Math.max(3, zoom - 12)));
on("fit", () => scale(($("scroll").clientWidth - 16) / (duration || 1)));
$("zoom").oninput = (e) => scale(Number(e.target.value));
$("filter").onchange = grid;
$("query").oninput = grid;
for (const id of ["sound", "settings", "detail", "audioTab"])
  on(id, () => {
    tab = id === "audioTab" ? "sound" : id;
    fields();
  });
on("grid", (e) => {
  const t = e.target.closest(".tile");
  if (t) select(t.dataset.id);
});
on("strip", (e) => {
  const clip = e.target.closest("[data-id]");
  if (clip) select(clip.dataset.id);
  else if (e.target.closest(".ruler")) {
    pause();
    seek((e.clientX - $("strip").getBoundingClientRect().left) / zoom);
  }
});
$("strip").ondragstart = (e) => {
  e.dataTransfer.setData("text/plain", e.target.dataset.id);
};
$("strip").ondragover = (e) => e.preventDefault();
$("strip").ondrop = (e) => {
  e.preventDefault();
  const id = e.dataTransfer.getData("text/plain"),
    dest = e.target.closest("[data-id]")?.dataset.id;
  const a = project.items.findIndex((x) => x.id === id),
    b = project.items.findIndex((x) => x.id === dest);
  if (a < 0 || b < 0 || a === b) return;
  checkpoint();
  project.items.splice(b, 0, project.items.splice(a, 1)[0]);
  change();
  select(id);
};
document.onkeydown = (e) => {
  if (dlg.open || !project || e.target.matches("input,textarea,select")) return;
  if (e.key === "ArrowLeft") step(-1);
  if (e.key === "ArrowRight") step(1);
  if (["1", "2", "3"].includes(e.key))
    mark(["保留", "备选", "去掉"][Number(e.key) - 1]);
  if (e.code === "Space" && !review) {
    e.preventDefault();
    play();
  }
};
async function picker() {
  const state = await api("/api");
  token = state.token;
  projects = state.projects;
  modal(
    "本地项目",
    projects
      .map(
        (p) =>
          '<button data-p="' +
          p.id +
          '" class="full">' +
          icon("Film") +
          escapeHTML(p.name) +
          "<small>" +
          p.year +
          "</small></button>",
      )
      .join("") +
      '<div class="rule"></div><label>新项目名称<input id="name" value="我的年度回顾"></label><label>年份<input id="year" type="number" value="' +
      new Date().getFullYear() +
      '"></label><button id="create" class="primary">新建项目</button>',
  );
  dlg
    .querySelectorAll("[data-p]")
    .forEach((b) => (b.onclick = () => openProject(b.dataset.p)));
  on("create", async () =>
    openProject(
      (await api("/new", { name: $("name").value, year: $("year").value })).id,
    ),
  );
  if (!project) {
    $("close").hidden = true;
    dlg.oncancel = (e) => {
      if (!project) e.preventDefault();
    };
  }
}
on("project", picker);
async function task(action, data) {
  if (processing) return;
  processing = true;
  try {
    await runTask(action, data);
  } finally {
    processing = false;
  }
}
async function runTask(action, data) {
  await persist();
  const { job } = await act(action, data);
  const exporting = action === "export";
  modal(
    exporting ? "导出视频" : "整理素材",
    '<p id="progress"></p><progress></progress>' +
      (desktop && exporting ? (windows ? '<p class="muted">渲染期间关闭窗口会最小化到任务栏。</p>' : '<p class="muted">关闭窗口后会继续渲染。点击程序坞中的 YearCut 可查看进度。</p>') : ""),
  );
  $("close").hidden = true;
  const block = (e) => e.preventDefault();
  dlg.addEventListener("cancel", block);
  try {
    while (true) {
      const state = await api("/job/" + job);
      $("progress").textContent = exporting
        ? "已渲染 " + state.progress + "%"
        : "已处理 " + state.progress + " 项";
      if (exporting) dlg.querySelector("progress").value = state.progress / 100;
      if (state.done) {
        if (state.error) throw Error(state.error);
        if (exporting) {
          modal(
            "成片已导出",
            '<p style="overflow-wrap:anywhere">' +
              escapeHTML(state.path) +
              "</p>" +
              (desktop
                ? '<button id="reveal" class="primary">' + (windows ? "在资源管理器中显示" : "在访达中显示") + "</button>"
                : '<a href="' + state.url + '">下载 MP4</a>'),
          );
          if (desktop) on("reveal", () => desktop.postMessage({ kind: "reveal", path: state.path }));
        } else {
          const r = state.result;
          await openProject(project.id);
          switchMode(true);
          toast(
            typeof r === "number"
              ? "已处理 " + r + " 张"
              : "新增 " +
                  (r.added || 0) +
                  " · 重复 " +
                  (r.duplicate || 0) +
                  " · 年份外 " +
                  (r.outside || 0) +
                  " · 失败 " +
                  (r.errors || 0),
          );
        }
        return;
      }
      await new Promise((r) => setTimeout(r, 650));
    }
  } catch (e) {
    if (action === "download") await openProject(project.id);
    modal("处理暂停", "<p>" + escapeHTML(e.message) + "</p>");
  } finally {
    dlg.removeEventListener("cancel", block);
    $("close").hidden = false;
  }
}
on("export", () => {
  modal(
    "导出视频",
    "<p>" +
      clips.length +
      " 个镜头　" +
      time(duration) +
      "　" +
      project.ratio +
      "　" +
      project.style +
      '</p><label>分辨率<select id="quality"><option value="1080">1080p · 高清</option><option value="720">720p · 标准</option><option value="360">360p · 快速校片</option></select></label><p class="muted">按剪辑预览生成 MP4 · H.264 · 25 fps</p><button id="go" class="primary">开始渲染</button>' +
      (project.master && !desktop
        ? '　<a download href="' + media("master") + '">下载原片</a>'
        : ""),
  );
  on("go", () => task("export", { quality: $("quality").value }));
});
on("backup", async () => {
  await persist();
  modal(
    "项目备份",
    '<p>保存顺序、标记、字幕与本机素材路径，恢复时需要相同的素材库。</p><button class="sub" id="json">导出 JSON</button><label>恢复本项目的标记与编辑<input type="file" id="restore" accept=".json"></label>',
  );
  on("json", () => {
    if (desktop) return desktop.postMessage({
      kind: "backup", contents: JSON.stringify(project, null, 2),
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([JSON.stringify(project, null, 2)], {
        type: "application/json",
      }),
    );
    a.download = "YearCut-" + project.year + ".json";
    a.click();
  });
  $("restore").onchange = async (e) => {
    const old = JSON.parse(await e.target.files[0].text());
    if (old.id !== project.id) throw Error("项目不匹配");
    checkpoint();
    await act("save", { ...old, revision: project.revision });
    await openProject(project.id);
  };
});
on("import", () => {
  modal(
    "导入素材",
    '<h4>本地文件夹</h4><label>照片或视频文件夹的完整路径<input id="folder" placeholder="粘贴本机目录路径"></label><label><input type="checkbox" id="yearOnly" checked style="width:auto;display:inline"> 仅导入 ' +
      project.year +
      ' 年素材</label><button id="scan" class="primary">扫描文件夹</button><div class="rule"></div><h4>Android · USB</h4><p class="muted">打开开发者选项与 USB 调试，在手机上允许此电脑。亲宝宝请先进入目标年份的月份网格或「所有照片」页。</p><button class="sub" id="camera">' +
      icon("Camera") +
      '相机相册</button><button class="sub" id="album">' +
      icon("Smartphone") +
      "亲宝宝概览</button>",
  );
  choosePath("folder", "folder", "选择照片文件夹…");
  on("scan", () =>
    task("scan", {
      folder: $("folder").value.trim(),
      yearOnly: $("yearOnly").checked,
    }),
  );
  on("camera", () => phone("camera"));
  on("album", () => phone("album"));
});
async function phone(mode, offset = 0) {
  await persist();
  modal("读取手机概览", "<progress></progress>");
  let data;
  try {
    data = await act("grid", { mode, offset });
  } catch (e) {
    if (dlg.open) modal("未能读取概览", "<p>" + escapeHTML(e.message) + "</p>");
    return;
  }
  if (!dlg.open) return;
  const camera = mode === "camera",
    chosen = new Set(),
    points = [];
  modal(
    camera ? "相机 · " + data.total + " 项" : "亲宝宝 · 当前概览",
    '<p class="muted">点击缩略图切换选择。' +
      (camera
        ? "缺少内嵌缩略图的照片仅显示文件名。"
        : "确认年份为 " +
          project.year +
          "。若无法识别网格，请直接在截图上点选。") +
      '</p><div id="phoneGrid"></div><div id="phoneScreen"></div><label>相册名称<input id="albumLabel" value="' +
      (camera ? "手机相机" : "亲宝宝") +
      '"></label><button class="primary" id="pull"></button><button id="more">下一页</button>',
  );
  const update = () => {
    $("pull").textContent =
      "确认下载 " + (chosen.size + points.length) + " 张原图";
    $("pull").disabled = !chosen.size && !points.length;
  };
  data.choices.forEach((x, i) => {
    const b = document.createElement("button");
    if (x.src) b.innerHTML = '<img src="' + x.src + '">';
    else b.textContent = x.name;
    b.onclick = () => {
      if (chosen.has(i)) chosen.delete(i);
      else chosen.add(i);
      b.classList.toggle("chosen", chosen.has(i));
      update();
    };
    $("phoneGrid").append(b);
    if (x.suggest) b.click();
  });
  if (!camera && !data.choices.length) {
    const screen = $("phoneScreen");
    function display() {
      screen.innerHTML =
        '<img src="' +
        data.screen +
        '">' +
        points
          .map(
            ([x, y], i) =>
              '<b style="left:' +
              (100 * x) / data.width +
              "%;top:" +
              (100 * y) / data.height +
              '%">' +
              (i + 1) +
              "</b>",
          )
          .join("");
    }
    display();
    screen.onclick = (e) => {
      const r = screen.getBoundingClientRect(),
        x = ((e.clientX - r.left) * data.width) / r.width,
        y = ((e.clientY - r.top) * data.height) / r.height;
      const index = points.findIndex(
        ([a, b]) => Math.hypot(a - x, b - y) < data.width * 0.055,
      );
      if (index >= 0) points.splice(index, 1);
      else points.push([x, y]);
      display();
      update();
    };
  }
  update();
  $("more").hidden = !camera || offset + 48 >= data.total;
  on("more", () => phone(mode, offset + 48));
  on("pull", () =>
    task("download", {
      batch: data.batch,
      confirmed: true,
      selected: [...chosen],
      points,
      album: $("albumLabel").value,
    }),
  );
}
async function start() {
  const data = await api("/api");
  token = data.token;
  const requested = new URLSearchParams(location.search).get("project");
  const last = requested
    ? data.projects.find((p) => p.id === requested)
    : data.projects.find((p) => p.id === localStorage.getItem("yearcut-project")) ||
      data.projects[0];
  if (last) await openProject(last.id);
  else await picker();
}
start();
