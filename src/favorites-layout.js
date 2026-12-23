// Reserve the row before first paint, without waiting for the app's imports.
// This is a layout hint only. The app validates every entry before rendering.
try {
  const items = JSON.parse(
    localStorage.getItem("time-weather:favorites:v1") ?? "[]",
  );
  if (Array.isArray(items) && items.length) {
    document.getElementById("favorites")?.removeAttribute("hidden");
  }
} catch {
  // Storage can be blocked or corrupt. Leave the empty row hidden.
}
