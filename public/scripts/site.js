const dialog = document.querySelector("dialog");
const title = document.getElementById("qr-title");
const titles = { wechat: "微信公众号", video: "微信视频号", apk: "新年小羊" };
for (const button of document.querySelectorAll("[data-channel]")) {
  button.addEventListener("click", () => {
    const channel = button.dataset.channel;
    title.textContent = titles[channel];
    for (const panel of dialog.querySelectorAll("[data-qr]")) {
      panel.hidden = panel.dataset.qr !== channel;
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
