chrome.sidePanel.setPanelBehavior({openPanelOnActionClick: true}).catch(console.error);

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'open-product-folder' || sender.url !== chrome.runtime.getURL('panel.html')) return;
  chrome.runtime.sendNativeMessage('com.pddtaobaolisting.folder', {
    folder: message.folder, token: message.token,
  }).then(sendResponse, error => sendResponse({status: 'connection_error', detail: error.message}));
  return true;
});
