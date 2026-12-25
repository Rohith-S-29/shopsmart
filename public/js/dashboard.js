<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"><title>Dashboard</title></head>
<body>
  <h1>Dashboard (coming soon)</h1>
  <p id="who"></p>
  <button onclick="logout()">Logout</button>
  <script>
    fetch('/api/auth/me').then(r => r.ok ? r.json() : Promise.reject())
      .then(d => document.getElementById('who').textContent = 'Logged in as ' + d.user.name + ' (' + d.user.role + ') at ' + d.shop.name)
      .catch(() => location.href = 'index.html');
    function logout() { fetch('/api/auth/logout', { method: 'POST' }).then(() => location.href = 'index.html'); }
  </script>
</body>
</html>