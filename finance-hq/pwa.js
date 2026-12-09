let installer;
const install = document.querySelector("#install");

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installer = event;
  install.hidden = false;
});

install.addEventListener("click", async () => {
  if (!installer) return;
  await installer.prompt();
  installer = undefined;
  install.hidden = true;
});

window.addEventListener("appinstalled", () => {
  installer = undefined;
  install.hidden = true;
});

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  navigator.serviceWorker
    .register("/sw.js")
    .catch((error) =>
      console.warn("App installation support is unavailable.", error),
    );
}
