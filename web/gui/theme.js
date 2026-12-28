// Runs before the first paint: the look the person chose for this browser (Account → How this site looks), else the device's.
(function () {
  var t = null;
  try { t = localStorage.getItem('rhapsode_theme'); } catch (e) { /* storage is off: the device decides */ }
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t;
})();
