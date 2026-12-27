// Fill-the-page sizing for the printed prescription. Unlike printFit.js (which
// only shrinks), this also grows: a short list gets larger type and taller rows
// so it reaches the signature block, and a long one is tightened just enough to
// stay on one page. The stylesheet reads two variables:
//   --s   type scale (fonts and cell padding)
//   --rp  extra space above and below each medicine row
// A list too long for one page even at minScale is split into sheets here, at
// normal size, rather than left to the browser, so the signature and address
// can be placed at the bottom of the last sheet.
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

    // A sheet stops a little short of full, in case print text wraps more.
    var room = avail - 4 * 96 / 25.4;
    var maxRowPad = 10 * 96 / 25.4;       // keeps a near-empty last sheet tidy

    var paginate = function () {
      var sheets = [], sheet;
      var tall = function () { return sheet.getBoundingClientRect().height; };
      var newSheet = function () {
        sheet = document.createElement('div');
        sheet.className = 'sheet measure';
        body.insertBefore(sheet, pc);
        sheets.push(sheet);
      };
      var newTable = function (source) {
        var t = source.cloneNode(false);
        t.appendChild(source.tHead.cloneNode(true));
        t.appendChild(document.createElement('tbody'));
        sheet.appendChild(t);
        return t;
      };
      body.classList.add('paged');
      newSheet();
      Array.prototype.slice.call(pc.children).forEach(function (node) {
        if (node.tagName !== 'TABLE' || !node.classList.contains('grid')) {
          sheet.appendChild(node);
          if (tall() > room && sheet.children.length > 1) {
            newSheet();
            sheet.appendChild(node);
          }
          return;
        }
        var heading = sheet.lastElementChild;
        if (!heading || !heading.classList.contains('section-title')) heading = null;
        var t = newTable(node);
        Array.prototype.slice.call(node.tBodies[0].rows).forEach(function (row) {
          t.tBodies[0].appendChild(row);
          if (tall() <= room || (sheets.length > 1 && sheet.querySelectorAll('tbody tr').length === 1)) return;
          row.remove();
          var carry = null;
          if (!t.tBodies[0].rows.length) { t.remove(); carry = heading; }
          heading = null;
          newSheet();
          if (carry) sheet.appendChild(carry);
          t = newTable(node);
          t.tBodies[0].appendChild(row);
        });
      });
      // The footer goes on the last sheet. If it won't fit there, the last few
      // medicines move over with it, so it is never on a page by itself.
      sheet.appendChild(pf);
      if (tall() > room) {
        var total = sheet.querySelectorAll('tbody tr').length;
        var tables = sheet.querySelectorAll('table.grid');
        var from = tables[tables.length - 1];
        var moving = from
          ? Array.prototype.slice.call(from.tBodies[0].rows, -Math.min(4, total - 1) || undefined)
          : [];
        if (total < 2) moving = [];
        var title = from && from.previousElementSibling;
        if (!title || !title.classList.contains('section-title')) title = null;
        pf.remove();
        // Anything printed below that table stays below it.
        var after = [];
        for (var next = from && from.nextElementSibling; next; next = next.nextElementSibling) after.push(next);
        newSheet();
        if (moving.length) {
          var whole = moving.length === from.tBodies[0].rows.length;
          if (whole && title) sheet.appendChild(title);
          var carried = newTable(from);
          moving.forEach(function (row) { carried.tBodies[0].appendChild(row); });
          if (whole) from.remove();
          after.forEach(function (node) { sheet.appendChild(node); });
        }
        sheet.appendChild(pf);
      }
      pc.remove();
      // Spread the last sheet's rows down towards the signature.
      var bodyRows = sheet.querySelectorAll('tbody tr').length;
      if (bodyRows) {
        var low = 0, high = maxRowPad;
        for (var i = 0; i < 20; i++) {
          var mid = (low + high) / 2;
          sheet.style.setProperty('--rp', mid + 'px');
          if (tall() <= room) low = mid; else high = mid;
        }
        sheet.style.setProperty('--rp', low + 'px');
      }
      sheets.forEach(function (s) { s.classList.remove('measure'); });
    };

    set('--rp', '0px');
    set('--s', ${minScale});
    if (height() > avail) {
      set('--s', 1);                       // runs over to page 2 anyway
      paginate();
    } else {
      largest('--s', ${minScale}, ${maxScale});
      largest('--rp', 0, avail / 2);
    }

    body.style.width = body.style.padding = body.style.minHeight = pc.style.flex = '';
  }
  if (document.readyState === 'complete') fill(); else window.addEventListener('load', fill);
})();
</script>`;
