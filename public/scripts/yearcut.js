const film = document.querySelector("#family-film");
const toggle = document.querySelector(".yc-play");
const poster = document.querySelector(".yc-poster");
const scenes = document.querySelector(".yc-scenes");
const errorMessage = document.querySelector(".yc-error");

function updateButton() {
  const paused = film.paused;
  toggle.querySelector("span").textContent = film.ended ? "再看一遍" : paused
    ? (film.currentTime ? "继续播放" : "播放全片") : "暂停播放";
  toggle.querySelector("path").setAttribute("d", paused
    ? "M4 2 16 9 4 16Z" : "M4 2h4v14H4zM11 2h4v14h-4z");
}

async function playFilm(start) {
  errorMessage.hidden = true;
  poster.hidden = true;
  film.controls = true;
  if (start !== undefined) film.currentTime = start;
  const bounds = film.getBoundingClientRect();
  if (bounds.top < 0 || bounds.bottom > window.innerHeight) {
    film.scrollIntoView({ block: "center" });
  }
  try {
    await film.play();
  } catch (error) {
    if (error.name !== "AbortError") errorMessage.hidden = false;
  }
}

toggle.addEventListener("click", () => film.paused ? playFilm() : film.pause());
for (const event of ["play", "pause", "ended", "seeked"]) {
  film.addEventListener(event, updateButton);
}
film.addEventListener("error", () => { errorMessage.hidden = false; });
for (const button of scenes.querySelectorAll("button")) {
  button.addEventListener("click", () => playFilm(Number(button.dataset.start)));
}
poster.addEventListener("click", () => playFilm());
film.controls = false;
poster.hidden = false;
toggle.hidden = false;
scenes.hidden = false;

const copyInstruction = document.querySelector("#yc-copy");
if (copyInstruction) {
  copyInstruction.hidden = false;
  copyInstruction.addEventListener("click", async () => {
    const prompt = document.querySelector("#yc-prompt");
    const status = document.querySelector("#yc-status");
    try {
      await navigator.clipboard.writeText(prompt.textContent.trim());
      status.textContent = "已复制，请粘贴到 Agent 对话框";
    } catch {
      prompt.closest("details").open = true;
      status.textContent = "请手动复制下方指令";
    }
  });
}
