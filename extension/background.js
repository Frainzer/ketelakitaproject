chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.type === 'SET_BADGE') {
    chrome.action.setBadgeText({ text: msg.online ? 'ON' : 'OFF' });
    chrome.action.setBadgeBackgroundColor({
      color: msg.online ? '#15803d' : '#b91c1c',
    });
  }
});
