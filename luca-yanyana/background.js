// Ikona tiklaninca yalnizca aktif sekmeye icerik betigini enjekte eder.
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab.id) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
  } catch (e) {
    console.warn("Luca Yan Yana: bu sayfaya enjekte edilemedi", e);
  }
});
