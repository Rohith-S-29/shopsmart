const $ = (id) => document.getElementById(id);

async function post(url, data) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data)
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || 'Something went wrong');
  return body;
}

$('showRegister').onclick = () => {
  $('loginForm').classList.add('hidden');
  $('registerForm').classList.remove('hidden');
};
$('showLogin').onclick = () => {
  $('registerForm').classList.add('hidden');
  $('loginForm').classList.remove('hidden');
};

$('loginForm').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await post('/api/auth/login', { email: $('loginEmail').value, password: $('loginPassword').value });
    location.href = 'dashboard.html';
  } catch (err) { $('msg').textContent = err.message; }
};

$('registerForm').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await post('/api/auth/register', {
      shopName: $('regShop').value,
      name: $('regName').value,
      email: $('regEmail').value,
      password: $('regPassword').value
    });
    location.href = 'dashboard.html';
  } catch (err) { $('msg').textContent = err.message; }
};