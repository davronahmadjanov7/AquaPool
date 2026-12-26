const password=document.querySelector('#password');
const message=document.querySelector('#password-error');
const encoder=new TextEncoder();

function checkPassword() {
  const value=password.value;
  const bytes=encoder.encode(value).length;
  const error=bytes>72 ? `Размер пароля в байтах — ${bytes}. Допустимо до 72.`
    : value && value.length<8 ? 'Введите не менее 8 символов.' : '';
  password.setCustomValidity(error);
  password.setAttribute('aria-invalid',String(Boolean(error)));
  message.textContent=error;
  message.hidden=!error;
}
password.addEventListener('input',checkPassword);
password.addEventListener('change',checkPassword);
password.form.addEventListener('submit',event=>{
  checkPassword();
  if (!password.reportValidity()) event.preventDefault();
});
