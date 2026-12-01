export const themeStorageKey = "thoughtjar-theme";

// Runs before first paint; keep the SPA head script in sync.
export const themeScript = `try{const theme=localStorage.getItem("${themeStorageKey}");if(theme==="light"||theme==="dark")document.documentElement.dataset.theme=theme}catch{}`;
