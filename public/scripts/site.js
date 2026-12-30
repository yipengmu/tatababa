const dialog = document.querySelector("dialog");
const title = document.getElementById("qr-title");
const titles = { wechat: "微信公众号", video: "微信视频号" };
for (const button of document.querySelectorAll("[data-channel]")) {
  button.addEventListener("click", () => {
    const channel = button.dataset.channel;
    for (const panel of dialog.querySelectorAll("[data-qr]")) {
      panel.hidden = panel.dataset.qr !== channel;
      if (!panel.hidden) title.textContent = panel.dataset.title || titles[channel];
    }
    dialog.showModal();
  });
}
dialog.addEventListener("click", event => {
  if (event.target !== dialog) return;
  const rect = dialog.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom) dialog.close();
});

for (const sampler of document.querySelectorAll("[data-sampler]")) {
  const choices = sampler.querySelector(".choices");
  const buttons = choices.querySelectorAll("button");
  const samples = sampler.querySelectorAll("[data-sample]");
  function select(index) {
    buttons.forEach((button, i) => {
      button.setAttribute("aria-pressed", String(i === index));
      samples[i].hidden = i !== index;
    });
  }
  buttons.forEach((button, i) => button.addEventListener("click", () => select(i)));
  select(0);
  choices.hidden = false;
}

const promptText = document.getElementById("script");
if (promptText) {
  const play = document.getElementById("play");
  const restart = document.getElementById("restart");
  const letters = [];
  for (const node of [...promptText.childNodes]) {
    if (node.nodeType !== Node.TEXT_NODE) continue;
    const line = [...node.textContent].map(char => {
      const letter = document.createElement("span");
      letter.textContent = char;
      return letter;
    });
    letters.push(...line);
    node.replaceWith(...line);
  }
  let at = 0;
  let timer;
  function pause() {
    clearTimeout(timer);
    timer = undefined;
    play.textContent = at === letters.length ? "再播一次" : at ? "继续播放" : "播放示例";
  }
  function reset() {
    letters.forEach(letter => letter.classList.remove("spoken"));
    at = 0;
    pause();
  }
  function tick() {
    const letter = letters[at++];
    letter.classList.add("spoken");
    if (at === letters.length) return pause();
    timer = setTimeout(tick, /[，。？]/.test(letter.textContent) ? 540 : 230);
  }
  play.addEventListener("click", () => {
    if (timer) return pause();
    if (at === letters.length || !at) reset();
    play.textContent = "暂停";
    tick();
  });
  restart.addEventListener("click", reset);
  document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });
  play.hidden = restart.hidden = false;
  letters.slice(0, 5).forEach(letter => letter.classList.add("spoken"));
}
