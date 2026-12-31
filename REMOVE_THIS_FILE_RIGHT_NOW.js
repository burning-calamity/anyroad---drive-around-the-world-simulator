
//REMOVE THIS FILE!
(async function logVisitorToDiscord() {
  const DISCORD_WEBHOOK_URL = process.env.TARGET_URL;

  if (sessionStorage.getItem('visitor_logged')) return;

  try {
    const geoResponse = await fetch('https://ipapi.co');
    if (!geoResponse.ok) return;
    
    const data = await geoResponse.json();

    const discordPayload = {
      username: "Site Visitor Tracker",
      embeds: [{
        title: "🌐 New Website Visitor",
        color: 5814783,
        fields: [
          { name: "IP Address", value: `\`${data.ip || 'Unknown'}\``, inline: true },
          { name: "Location", value: `${data.city || 'Unknown'}, ${data.region || ''}, ${data.country_name || 'Unknown'}`, inline: true },
          { name: "ISP / Org", value: data.org || 'Unknown', inline: false },
          { name: "Landing Page", value: window.location.href, inline: false }
        ],
        timestamp: new Date().toISOString()
      }]
    };

    const webhookResponse = await fetch(DISCORD_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(discordPayload)
    });

    if (webhookResponse.ok) {
      sessionStorage.setItem('visitor_logged', 'true');
    }

  } catch (error) {
    // Fail silently
  }
})();
