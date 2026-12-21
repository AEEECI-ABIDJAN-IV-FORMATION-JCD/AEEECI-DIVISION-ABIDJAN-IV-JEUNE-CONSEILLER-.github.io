if (window.top !== window.self) {
  document.documentElement.style.display = "none";
  window.top.location.href = window.location.href;
}
