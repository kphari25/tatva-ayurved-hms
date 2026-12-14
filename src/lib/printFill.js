// Fill-the-page sizing for the printed prescription. Unlike printFit.js (which
// only shrinks), this also grows: a short list gets larger type and taller rows
// so it reaches the signature block, and a long one is tightened just enough to
// stay on one page. The stylesheet reads two variables:
//   --s   type scale (fonts and cell padding)
//   --rp  extra space above and below each medicine row
// A list too long for one page even at minScale prints at normal size across
// pages.
export const fillPageScript = ({ availableMm, widthMm, minScale = 0.8, maxScale = 1.6 }) => `<script>
(function () {
  function fill() {
    var root = document.documentElement, body = document.body;
    var pc = document.querySelector('.page-content');
    var pf = document.querySelector('.print-footer');
    if (!pc || !pf) return;
    // Measure at the width it has on paper, with nothing stretched.
    body.style.width = '${widthMm}mm';
    body.style.padding = '0';
    body.style.minHeight = '0';
    pc.style.flex = 'none';

    var avail = ${availableMm} * 96 / 25.4;
    var set = function (name, value) { root.style.setProperty(name, value); };
    var height = function () {
      return pc.getBoundingClientRect().height + pf.getBoundingClientRect().height +
        parseFloat(getComputedStyle(pf).marginTop || 0);
    };
    // A word wider than its column would be split mid-word, so that size
    // "doesn't fit" either. (Table cells don't report this through
    // scrollWidth, hence measuring the words.)
    var pen = document.createElement('canvas').getContext('2d');
    var cells = Array.prototype.slice.call(document.querySelectorAll('table.grid th, table.grid td'));
    var wordsFit = function () {
      return cells.every(function (c) {
        var cs = getComputedStyle(c);
        pen.font = cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
        var room = c.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
        return c.textContent.split(/[\\s-]+/).every(function (w) { return pen.measureText(w).width * 1.04 <= room; });   // print text runs slightly wider
      });
    };
    var fits = function () { return height() <= avail && wordsFit(); };
    var largest = function (name, low, high) {
      for (var i = 0; i < 20; i++) {
        var mid = (low + high) / 2;
        set(name, mid + (name === '--rp' ? 'px' : ''));
        if (fits()) low = mid; else high = mid;
      }
      set(name, low + (name === '--rp' ? 'px' : ''));
    };

    set('--rp', '0px');
    set('--s', ${minScale});
    if (height() > avail) {
      set('--s', 1);                       // runs over to page 2 anyway
    } else {
      largest('--s', ${minScale}, ${maxScale});
      largest('--rp', 0, avail / 2);
    }

    body.style.width = body.style.padding = body.style.minHeight = pc.style.flex = '';
  }
  if (document.readyState === 'complete') fill(); else window.addEventListener('load', fill);
})();
</script>`;
