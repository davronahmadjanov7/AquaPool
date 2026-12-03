const endpoint = 'https://api.open-meteo.com/v1/forecast?latitude=43.24&longitude=76.89&current=temperature_2m&timezone=Asia%2FAlmaty';
const button=document.querySelector('#visit-weather');
const result=document.querySelector('#visit-weather-result');

button.addEventListener('click',async ()=>{
  button.disabled=true;
  result.textContent='Загружаем погоду…';
  try {
    const response=await fetch(endpoint,{signal:AbortSignal.timeout(6000),credentials:'omit',referrerPolicy:'no-referrer'});
    if (!response.ok) throw new Error();
    const {current}=await response.json();
    if (!Number.isFinite(current?.temperature_2m)) throw new Error();
    result.textContent='Сейчас в Алматы: '+Math.round(current.temperature_2m)+' °C · Open-Meteo';
  } catch {
    result.textContent='Погода сейчас недоступна. Попробуйте позже.';
  } finally { button.disabled=false; }
});
