// Draws one *.dc.html screen of this folder when it is opened in a browser.
//
// A screen is a template inside <x-dc> plus a class with the screen's logic:
//   {{ name }} / {{ row.name }}        a value from the class's renderVals()
//   <sc-if value="{{ flag }}">         its content, when the flag is true
//   <sc-for list="{{ rows }}" as="r">  its content, once per item
//   onClick="{{ handler }}"            a function from renderVals()
// The class keeps its data in `state` and changes it with setState(), which draws the screen again.
(function () {
  'use strict';

  const WHOLE = /^\s*\{\{\s*([\w$.]+)\s*\}\}\s*$/;
  const HOLE = /\{\{\s*([\w$.]+)\s*\}\}/g;

  function lookup(scope, path) {
    if (path === 'true') return true;
    if (path === 'false') return false;
    let value = scope;
    for (const key of path.split('.')) {
      if (value == null) return undefined;
      value = value[key];
    }
    return value;
  }

  function fill(text, scope) {
    return text.replace(HOLE, (m, path) => {
      const value = lookup(scope, path);
      return value == null ? '' : String(value);
    });
  }

  function drawChildren(template, scope, out) {
    for (const child of template.childNodes) draw(child, scope, out);
  }

  function draw(node, scope, out) {
    if (node.nodeType === Node.TEXT_NODE) {
      out.appendChild(document.createTextNode(fill(node.nodeValue, scope)));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const tag = node.localName;
    if (tag === 'helmet') return;
    if (tag === 'sc-if') {
      const m = WHOLE.exec(node.getAttribute('value') || '');
      if (m && lookup(scope, m[1])) drawChildren(node, scope, out);
      return;
    }
    if (tag === 'sc-for') {
      const m = WHOLE.exec(node.getAttribute('list') || '');
      const list = (m && lookup(scope, m[1])) || [];
      const name = node.getAttribute('as');
      for (const item of list) {
        const inner = Object.create(scope);
        inner[name] = item;
        drawChildren(node, inner, out);
      }
      return;
    }

    const el = document.createElementNS(node.namespaceURI, tag);
    for (const attr of node.attributes) {
      const whole = WHOLE.exec(attr.value);
      if (attr.name.startsWith('on')) {
        const handler = whole && lookup(scope, whole[1]);
        // onChange means "on every keystroke" in a field.
        const field = tag === 'input' || tag === 'textarea';
        const event = attr.name === 'onchange' && field ? 'input' : attr.name.slice(2);
        if (typeof handler === 'function') el.addEventListener(event, handler);
        continue;
      }
      if (!whole) {
        el.setAttribute(attr.name, fill(attr.value, scope));
        continue;
      }
      const value = lookup(scope, whole[1]);
      if (attr.name === 'value' && (tag === 'input' || tag === 'textarea')) {
        el.value = value == null ? '' : String(value);
      } else if (attr.name.startsWith('aria-')) {
        el.setAttribute(attr.name, String(!!value && value !== 'false' ? value : false));
      } else if (value != null && value !== false) {
        el.setAttribute(attr.name, value === true ? '' : String(value));
      }
    }
    drawChildren(node, scope, el);
    out.appendChild(el);
  }

  // Where an element sits under the mount, as child indexes, so it can be found again after a redraw.
  function pathOf(el, root) {
    const path = [];
    for (let at = el; at && at !== root; at = at.parentNode) {
      path.unshift(Array.prototype.indexOf.call(at.parentNode.childNodes, at));
    }
    return path;
  }

  function find(root, path) {
    let at = root;
    for (const i of path) {
      at = at && at.childNodes[i];
    }
    return at;
  }

  function start() {
    const mount = document.querySelector('x-dc');
    const source = document.querySelector('script[data-dc-script]');
    if (!mount || !source) return;

    const helmet = mount.querySelector('helmet');
    if (helmet) while (helmet.firstChild) document.head.appendChild(helmet.firstChild);

    const template = document.createDocumentFragment();
    while (mount.firstChild) template.appendChild(mount.firstChild);
    mount.style.display = 'block';

    let queued = false;
    let component;

    function render() {
      queued = false;
      const active = document.activeElement;
      const focus = active && mount.contains(active) ? {
        path: pathOf(active, mount),
        from: active.selectionStart, to: active.selectionEnd,
      } : null;
      const scrolled = [];
      for (const el of mount.querySelectorAll('*')) {
        if (el.scrollTop) scrolled.push([pathOf(el, mount), el.scrollTop]);
      }

      const next = document.createDocumentFragment();
      drawChildren(template, component.renderVals(), next);
      mount.replaceChildren(next);

      for (const [path, top] of scrolled) {
        const el = find(mount, path);
        if (el) el.scrollTop = top;
      }
      const again = focus && find(mount, focus.path);
      if (again && again.focus) {
        again.focus({ preventScroll: true });
        if (focus.from != null && again.setSelectionRange) {
          try { again.setSelectionRange(focus.from, focus.to); } catch (e) { /* not a text field */ }
        }
      }
    }

    class DCLogic {
      constructor(props) {
        this.props = props || {};
      }

      setState(change) {
        this.state = Object.assign({}, this.state, change);
        if (!queued) {
          queued = true;
          Promise.resolve().then(render);
        }
      }
    }

    let props = {};
    try { props = JSON.parse(source.getAttribute('data-props') || '{}'); } catch (e) { /* no props */ }
    const Component = new Function('DCLogic', source.textContent + '\nreturn Component;')(DCLogic);
    component = new Component(props);
    render();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
