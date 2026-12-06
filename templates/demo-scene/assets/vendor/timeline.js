/**
 * PixelFrames timeline — a deterministic, seekable animation controller.
 *
 * Part of PixelFrames (GPL-3.0-or-later). No third-party code.
 *
 * HyperFrames drives a composition by calling `seek(seconds)` on the object
 * registered at `window.__timelines[<data-composition-id>]`. GSAP satisfies that
 * by happenstance; this controller implements the same surface directly, so the
 * stack stays free of non-GPL animation libraries:
 *
 *   seek(t, suppressEvents)   required
 *   duration() / totalDuration()
 *   pause() / play()          optional, the renderer never plays
 *   time() / progress()
 *   getChildren()             optional, returns [] (no tween boundaries to probe)
 *
 * Every property is a pure function of `t`: no clocks, no requestAnimationFrame,
 * no interpolation state carried between seeks. Seeking backwards is exact.
 */

(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.PixelFrames = root.PixelFrames || {};
    root.PixelFrames.timeline = api.timeline;
    root.PixelFrames.eases = api.eases;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var DEFAULTS = {
    x: 0,
    y: 0,
    scale: 1,
    scaleX: 1,
    scaleY: 1,
    rotate: 0,
    opacity: 1,
    width: null,
    height: null,
    visibility: null,
  };

  var TRANSFORM_KEYS = ['x', 'y', 'scale', 'scaleX', 'scaleY', 'rotate'];
  var STYLE_KEYS = ['opacity', 'width', 'height', 'visibility'];

  var EASES = {
    none: function (p) {
      return p;
    },
    linear: function (p) {
      return p;
    },
    inOutCubic: function (p) {
      return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
    },
    outCubic: function (p) {
      return 1 - Math.pow(1 - p, 3);
    },
  };

  function stepsEase(count) {
    var n = Math.max(1, Math.floor(count));
    return function (p) {
      return Math.floor(p * n) / n;
    };
  }

  function resolveEase(ease) {
    if (typeof ease === 'function') return ease;
    if (!ease) return EASES.none;
    var match = /^steps\(\s*(\d+)\s*\)$/.exec(String(ease));
    if (match) return stepsEase(Number(match[1]));
    var named = EASES[ease];
    if (!named) throw new Error('PixelFrames.timeline: unknown ease "' + ease + '"');
    return named;
  }

  function clamp01(value) {
    return value < 0 ? 0 : value > 1 ? 1 : value;
  }

  function createTimeline(options) {
    var opts = options || {};
    var duration = Number(opts.duration) || 0;
    var items = [];
    var elements = [];
    var originals = [];
    var originalsIndex = new Map();
    var sorted = true;
    var currentTime = 0;
    var paused = true;

    function resolveTargets(target) {
      if (typeof target === 'string') return Array.prototype.slice.call(document.querySelectorAll(target));
      if (Array.isArray(target)) return target;
      if (target && target.nodeType) return [target];
      throw new Error('PixelFrames.timeline: target must be a selector, element or array');
    }

    function register(el) {
      if (!originalsIndex.has(el)) {
        originalsIndex.set(el, originals.length);
        originals.push({
          transform: el.style.transform,
          opacity: el.style.opacity,
          width: el.style.width,
          height: el.style.height,
          visibility: el.style.visibility,
        });
        elements.push(el);
      }
    }

    function pushItem(item) {
      resolveTargets(item.target).forEach(function (el) {
        register(el);
        items.push({
          kind: item.kind,
          el: el,
          at: item.at,
          duration: item.duration,
          from: item.from,
          to: item.to,
          ease: item.ease,
        });
      });
      sorted = false;
    }

    /** Instant state change at `at` — the pixel-art frame cut. */
    function set(target, props, at) {
      pushItem({ kind: 'set', target: target, at: Number(at) || 0, to: props });
      return api;
    }

    function fromTo(target, from, to, at, options2) {
      var o = options2 || {};
      pushItem({
        kind: 'tween',
        target: target,
        at: Number(at) || 0,
        duration: Number(o.duration) || 0,
        from: from || {},
        to: to || {},
        ease: resolveEase(o.ease),
      });
      return api;
    }

    function sortItems() {
      if (sorted) return;
      items.sort(function (a, b) {
        return a.at - b.at;
      });
      sorted = true;
    }

    function restoreAll() {
      for (var i = 0; i < elements.length; i++) {
        var el = elements[i];
        var original = originals[i];
        el.style.transform = original.transform;
        el.style.opacity = original.opacity;
        el.style.width = original.width;
        el.style.height = original.height;
        el.style.visibility = original.visibility;
      }
    }

    function writeStyles(states) {
      states.forEach(function (state, el) {
        var parts = [];
        if (state.transform) {
          if (state.x !== 0 || state.y !== 0) {
            parts.push('translate(' + state.x + 'px, ' + state.y + 'px)');
          }
          if (state.scale !== 1 || state.scaleX !== 1 || state.scaleY !== 1) {
            parts.push('scale(' + state.scale * state.scaleX + ', ' + state.scale * state.scaleY + ')');
          }
          if (state.rotate !== 0) parts.push('rotate(' + state.rotate + 'deg)');
          el.style.transform = parts.join(' ');
        }
        if (state.style) {
          if (state.opacity !== null) el.style.opacity = String(state.opacity);
          if (state.width !== null) el.style.width = state.width + 'px';
          if (state.height !== null) el.style.height = state.height + 'px';
          if (state.visibility !== null) el.style.visibility = state.visibility;
        }
      });
    }

    function render() {
      sortItems();
      restoreAll();

      var states = new Map();

      function stateFor(el) {
        var state = states.get(el);
        if (!state) {
          state = {
            transform: false,
            style: false,
            x: 0,
            y: 0,
            scale: 1,
            scaleX: 1,
            scaleY: 1,
            rotate: 0,
            opacity: null,
            width: null,
            height: null,
            visibility: null,
          };
          states.set(el, state);
        }
        return state;
      }

      function apply(el, props, fromProps, progress) {
        var state = stateFor(el);
        for (var key in props) {
          if (!Object.prototype.hasOwnProperty.call(props, key)) continue;
          var to = props[key];
          var from = fromProps && fromProps[key] !== undefined ? fromProps[key] : DEFAULTS[key];
          var value =
            progress === undefined ? to : from + (to - from) * progress;

          if (TRANSFORM_KEYS.indexOf(key) !== -1) {
            state.transform = true;
            state[key] = value;
          } else if (STYLE_KEYS.indexOf(key) !== -1) {
            state.style = true;
            state[key] = value;
          } else {
            throw new Error('PixelFrames.timeline: unsupported property "' + key + '"');
          }
        }
      }

      for (var i = 0; i < items.length; i++) {
        var item = items[i];

        // Items never reach backwards: before `at` the element keeps whatever
        // the authored CSS says. That makes disjoint tweens on one element
        // (fade-in then fade-out) compose without clobbering each other.
        if (currentTime + 1e-9 < item.at) continue;

        if (item.kind === 'set') {
          apply(item.el, item.to);
          continue;
        }

        var progress;
        if (item.duration <= 0) {
          progress = currentTime + 1e-9 >= item.at ? 1 : 0;
        } else {
          progress = clamp01((currentTime - item.at) / item.duration);
        }
        apply(item.el, item.to, item.from, item.ease(progress));
      }

      writeStyles(states);
    }

    var api = {
      /** Jump to an absolute time in seconds. The renderer's only required call. */
      seek: function (time) {
        currentTime = Math.max(0, Number(time) || 0);
        render();
        return api;
      },
      pause: function () {
        paused = true;
        return api;
      },
      play: function () {
        paused = false;
        return api;
      },
      paused: function () {
        return paused;
      },
      time: function (value) {
        if (value === undefined) return currentTime;
        return api.seek(value);
      },
      totalTime: function (value) {
        if (value === undefined) return currentTime;
        return api.seek(value);
      },
      duration: function () {
        return duration;
      },
      totalDuration: function () {
        return duration;
      },
      progress: function () {
        return duration > 0 ? clamp01(currentTime / duration) : 0;
      },
      /**
       * GSAP-shaped child records. HyperFrames' lint walks `getChildren(true,
       * true, false)` and asks each child for `globalTime`, `totalDuration`,
       * `targets` and `vars`; exposing that shape lets the motion checks see
       * this timeline exactly as they would see a GSAP one.
       */
      getChildren: function () {
        return items
          .filter(function (item) {
            return item.kind === 'tween' && item.duration > 0;
          })
          .map(function (item) {
            return {
              vars: item.to,
              parent: null,
              targets: function () {
                return [item.el];
              },
              totalDuration: function () {
                return item.duration;
              },
              duration: function () {
                return item.duration;
              },
              startTime: function (value) {
                if (value === undefined) return item.at;
                item.at = Number(value) || 0;
                sorted = false;
                return this;
              },
              globalTime: function (local) {
                return item.at + (Number(local) || 0);
              },
            };
          });
      },
      globalTime: function (local) {
        return local === undefined ? currentTime : Number(local) || 0;
      },
      kill: function () {
        items = [];
        restoreAll();
        elements = [];
        originals = [];
        originalsIndex = new Map();
        return api;
      },
      set: set,
      fromTo: fromTo,
      to: function (target, props, at, options2) {
        return fromTo(target, {}, props, at, options2);
      },
      from: function (target, props, at, options2) {
        return fromTo(target, props, {}, at, options2);
      },
    };

    return api;
  }

  return { timeline: createTimeline, eases: EASES };
});
