const oldLinks=new Map([['#schedule','/book'],['#services','/services'],['#about','/visit'],['#account-page','/account'],['#admin','/admin']]);
const redirect=()=>{const target=oldLinks.get(location.hash);if(target) location.replace(target);};
redirect();
window.addEventListener('hashchange',redirect);
