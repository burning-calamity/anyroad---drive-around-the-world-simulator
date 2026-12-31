
(async function reportVisitor() {
  try {
    if (sessionStorage.getItem('visitor_logged') === 'true') return;

    const response = await fetch('/api/visitor', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    if (!response.ok) throw new Error(`Visitor report failed (${response.status})`);

    sessionStorage.setItem('visitor_logged', 'true');
  } catch (error) {
    console.error('Could not report visitor IP:', error);
  }
})();
 
