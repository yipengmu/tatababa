export const sheepApk = {
  channel: "apk", title: "新年小羊", image: "/assets/sheep-android.png",
  url: "/downloads/newyear-sheep-0.9.2.apk", version: "0.9.2", size: "52.7"
};
export const voiceApk = {
  channel: "voice", title: "口播搭档", image: "/assets/voiceover-android.png",
  url: "/downloads/voiceover-1.0.apk", version: "1.0", size: "66.2"
};

// Routes and partials are fixed here. Editorial content stays in the site repository.
export const pages = [
  { id: "newyear-sheep", slug: "newyear-sheep", subtitle: "塔塔爸爸的羊年贺卡相机", apk: sheepApk },
  { id: "life-dao-de-jing", slug: "daodejing", subtitle: "一起读书 · 公益共读" },
  { id: "career-family-tree", slug: "family-tree", subtitle: "年轻人的第一份家谱" },
  { id: "career-teleprompter", slug: "voiceover", subtitle: "安卓提词、录制与字幕", apk: voiceApk }
];
