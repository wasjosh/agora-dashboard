// background.js
console.log("Agora background script loaded");

const TASTEDIVE_API_KEY = ''; // Add your TasteDive API key here (request from https://tastedive.com/account/api_access)

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: "agora",
    title: "Agora",
    contexts: ["selection"]
  });
  chrome.contextMenus.create({
    id: "agoraDefine",
    parentId: "agora",
    title: "Define",
    contexts: ["selection"]
  });
  chrome.contextMenus.create({
    id: "agoraMap",
    parentId: "agora",
    title: "Map",
    contexts: ["selection"]
  });
  chrome.contextMenus.create({
    id: "agoraTaste",
    parentId: "agora",
    title: "TasteDive",
    contexts: ["selection"]
  });
  chrome.contextMenus.create({
    id: "agoraYT",
    parentId: "agora",
    title: "Youtube",
    contexts: ["selection"]
  });
  chrome.contextMenus.create({
    id: "agoraWatch",
    parentId: "agora",
    title: "Watch",
    contexts: ["selection"]
  });
  chrome.contextMenus.create({
    id: "agora1337",
    parentId: "agora",
    title: "1337",
    contexts: ["selection"]
  });

  // Set up declarativeNetRequest rule to bypass CORS for TasteDive API
  const rule = {
    id: 1,
    priority: 1,
    action: {
      type: "modifyHeaders",
      responseHeaders: [
        { header: "Access-Control-Allow-Origin", operation: "set", value: "*" },
        { header: "Access-Control-Allow-Methods", operation: "set", value: "GET, POST, OPTIONS" },
        { header: "Access-Control-Allow-Headers", operation: "set", value: "*" }
      ]
    },
    condition: {
      urlFilter: "||tastedive.com/api/*",
      resourceTypes: ["xmlhttprequest"]
    }
  };

  chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [1], // Remove if it already exists to avoid duplicates
    addRules: [rule]
  }, () => {
    if (chrome.runtime.lastError) {
      console.error('Error adding declarativeNetRequest rule:', chrome.runtime.lastError);
    } else {
      console.log('declarativeNetRequest rule added successfully for TasteDive CORS bypass');
    }
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const sanitizedText = encodeURIComponent(info.selectionText.trim());
  if (info.menuItemId === "agoraMap") {
    chrome.tabs.create({ url: `https://maps.google.com/?q=${sanitizedText}` });
  } else if (info.menuItemId === "agoraDefine") {
    chrome.tabs.create({ url: `https://www.dictionary.com/browse/${sanitizedText}` });
  } else if (info.menuItemId === "agora1337") {
    chrome.tabs.create({ url: `https://www.1377x.to/srch?search=${sanitizedText}` });
  } else if (info.menuItemId === "agoraWatch") {
    chrome.tabs.create({ url: `https://hydrahd.io/index.php?menu=search&query=${sanitizedText}` });
  } else if (info.menuItemId === "agoraYT") {
    chrome.tabs.create({ url: `https://www.youtube.com/results?search_query=${sanitizedText}` });
  } else if (info.menuItemId === "agoraTaste") {
    if (!TASTEDIVE_API_KEY) {
      console.error('TasteDive API key is not set. Please add your key in background.js.');
      const errorHtml = `<html><body><h1>Error</h1><p>TasteDive API key is not set. Please request a key from TasteDive and add it to the extension's background.js file.</p></body></html>`;
      const dataUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(errorHtml);
      chrome.tabs.create({ url: dataUrl });
      return;
    }

    const query = info.selectionText.trim();
    const sanitizedQuery = encodeURIComponent(query);
    // Added &type=movies as it's required; change to other types like 'music', 'books' if needed
    const apiUrl = `https://tastedive.com/api/similar?q=${sanitizedQuery}&type=movies&k=${TASTEDIVE_API_KEY}&info=1&limit=20`;

    fetch(apiUrl)
      .then(response => {
        if (!response.ok) {
          throw new Error(`HTTP error! status: ${response.status}`);
        }
        return response.json();
      })
      .then(data => {
        let html = `
          <html>
            <head>
              <title>Recommendations for ${query}</title>
              <style>
                body { font-family: sans-serif; margin: 20px; background: #f5f5f5; color: #333; }
                h1 { color: #007bff; }
                ul { list-style-type: none; padding: 0; }
                li { margin-bottom: 20px; padding: 10px; background: white; border-radius: 8px; box-shadow: 0 2px 4px rgba(0,0,0,0.1); }
                strong { font-size: 1.2em; }
                p { margin: 5px 0; color: #555; }
                a { color: #007bff; text-decoration: none; }
                a:hover { text-decoration: underline; }
              </style>
            </head>
            <body>
              <h1>Recommendations for "${query}"</h1>
        `;

        if (data.Similar && data.Similar.Results && data.Similar.Results.length > 0) {
          html += '<ul>';
          data.Similar.Results.forEach(item => {
            html += `
              <li>
                <strong>${item.Name}</strong> (${item.Type})
            `;
            if (item.wTeaser) {
              html += `<p>${item.wTeaser}</p>`;
            }
            if (item.yUrl) {
              html += `<a href="${item.yUrl}" target="_blank">Watch on YouTube</a>`;
            }
            if (item.wUrl) {
              html += ` | <a href="${item.wUrl}" target="_blank">Wikipedia</a>`;
            }
            html += '</li>';
          });
          html += '</ul>';
        } else {
          html += '<p>No recommendations found.</p>';
        }

        html += '</body></html>';

        const dataUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
        chrome.tabs.create({ url: dataUrl });
      })
      .catch(error => {
        console.error('Error fetching TasteDive API:', error);
        const errorHtml = `
          <html>
            <body>
              <h1>Error</h1>
              <p>${error.message}</p>
              <p>Make sure your API key is valid and you have internet connection.</p>
            </body>
          </html>
        `;
        const dataUrl = 'data:text/html;charset=utf-8,' + encodeURIComponent(errorHtml);
        chrome.tabs.create({ url: dataUrl });
      });
  }
});