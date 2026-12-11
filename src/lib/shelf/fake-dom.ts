// A tiny DOM, just enough for the render builders: elements with children,
// attributes, classes, dataset, style properties and text.

class FakeStyle {
  props = new Map<string, string>();
  setProperty(name: string, value: string) { this.props.set(name, value); }
  getPropertyValue(name: string) { return this.props.get(name) ?? ''; }
}

export class FakeNode {
  children: FakeNode[] = [];
  parent: FakeNode | null = null;
  text = '';
  tagName: string;
  constructor(tagName: string) { this.tagName = tagName; }
  get textContent(): string { return this.text + this.children.map((child) => child.textContent).join(''); }
  set textContent(value: string) { this.children = []; this.text = String(value); }
  append(...nodes: (FakeNode | string)[]) {
    for (const node of nodes) {
      const child = typeof node === 'string' ? Object.assign(new FakeNode('#text'), { text: node }) : node;
      child.parent = this;
      this.children.push(child);
    }
  }
  replaceChildren(...nodes: (FakeNode | string)[]) { this.children = []; this.text = ''; this.append(...nodes); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this); }
}

export class FakeElement extends FakeNode {
  attributes = new Map<string, string>();
  dataset: Record<string, string> = {};
  style = new FakeStyle();
  className = '';
  hidden = false;
  disabled = false;
  type = '';
  value = '';
  listeners = new Map<string, ((event: unknown) => void)[]>();
  get classList() {
    const self = this;
    return {
      contains: (name: string) => self.className.split(/\s+/).includes(name),
      add: (...names: string[]) => { self.className = [...new Set([...self.className.split(/\s+/).filter(Boolean), ...names])].join(' '); },
      remove: (...names: string[]) => { self.className = self.className.split(/\s+/).filter((name) => !names.includes(name)).join(' '); },
      toggle: (name: string, force?: boolean) => {
        const on = force ?? !self.classList.contains(name);
        if (on) self.classList.add(name); else self.classList.remove(name);
        return on;
      },
    };
  }
  setAttribute(name: string, value: string) { this.attributes.set(name, String(value)); }
  getAttribute(name: string) { return this.attributes.get(name) ?? null; }
  removeAttribute(name: string) { this.attributes.delete(name); }
  addEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  /** Depth-first search by a predicate. */
  find(test: (el: FakeElement) => boolean): FakeElement | null {
    for (const child of this.children) {
      if (child instanceof FakeElement) {
        if (test(child)) return child;
        const deep = child.find(test);
        if (deep) return deep;
      }
    }
    return null;
  }
  findAll(test: (el: FakeElement) => boolean): FakeElement[] {
    const out: FakeElement[] = [];
    for (const child of this.children) {
      if (child instanceof FakeElement) {
        if (test(child)) out.push(child);
        out.push(...child.findAll(test));
      }
    }
    return out;
  }
  byClass(name: string) { return this.find((el) => el.classList.contains(name)); }
  allByClass(name: string) { return this.findAll((el) => el.classList.contains(name)); }
}

export const fakeDocument = {
  createElement: (tag: string) => new FakeElement(tag),
  createElementNS: (_ns: string, tag: string) => new FakeElement(tag),
  createTextNode: (text: string) => Object.assign(new FakeNode('#text'), { text }),
} as unknown as Document;
