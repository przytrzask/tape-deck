import {
  AssetId,
  EFFECT_PARAMS,
  PRESET_NAMES,
  effectsIn,
  findInstance,
  isParamShown,
  moveInstance,
  removeInstance,
  resetInstance,
  setInstanceEnabled,
  setInstanceOverlay,
} from "@tape-deck/domain";
import type {
  EffectIdValue,
  EffectInstanceValue,
  LookValue,
  OverlaySummaryValue,
  ParamSpec,
} from "@tape-deck/domain";
import { EFFECTS, EFFECTS_BY_ID, effectNumber } from "@tape-deck/engine";
import { Option, Schema } from "effect";
import { Component, Mount } from "effect/ui";
import type { Html } from "effect/ui/html";

import { Edits } from "../client/edit.js";
import type { EditValue } from "../client/edit.js";
import { ChosenInView } from "../features/rack/chosen-in-view.js";
import { EditorMessage } from "./editor-state.js";
import type { EditorMessageValue } from "./editor-state.js";
import type { LookScope } from "./timeline-model.js";

type H = Html.H<EditorMessageValue>;

export interface OverlayChoices {
  readonly list: readonly OverlaySummaryValue[];
  readonly note: string | null;
  readonly search: string;
}

export const overlayMatches = (
  overlay: OverlaySummaryValue,
  search: string
) => {
  const haystack = [
    overlay.folder,
    overlay.name,
    overlay.blend,
    overlay.transparent ? "alpha transparent" : "",
    overlay.greenScreen ? "key green screen" : "",
  ]
    .join(" ")
    .toLowerCase();

  return search
    .toLowerCase()
    .split(/\s+/u)
    .filter((word) => word !== "")
    .every((word) => haystack.includes(word));
};

const decodeAsset = Schema.decodeUnknownOption(AssetId);

const edit = (value: EditValue) => EditorMessage.RequestedEdit({ edit: value });

export const CHIP_TYPE = "application/x-tape-deck-effect";

export const effectLabel = (effectId: EffectIdValue) =>
  `${effectNumber(effectId)} ${EFFECTS_BY_ID[effectId].name}`;

const assetName = (assetId: string) => assetId.split("/").at(-1) ?? assetId;

export const chipLabel = (instance: EffectInstanceValue) =>
  instance.effectId === "overlay"
    ? `${EFFECTS_BY_ID.overlay.name} · ${Option.match(instance.overlay, {
        onNone: () => "NO VIDEO",
        onSome: assetName,
      })}`
    : EFFECTS_BY_ID[instance.effectId].name;

export const effectList = (
  h: H,
  scope: LookScope,
  filter: string,
  firstOverlay: string | null
) => {
  const active = effectsIn(scope.look);
  const query = filter.trim().toUpperCase();

  const shown = EFFECTS.filter(
    (effect) =>
      query === "" ||
      effect.name.includes(query) ||
      effect.group.includes(query)
  );

  const groups = [...new Set(shown.map((effect) => effect.group))];

  return h.nav
    .attr("aria-label", "Tape effects")
    .class("fxlist")
    .children(
      groups.map((group) =>
        h.section
          .key(group)
          .attr("aria-label", group)
          .children(
            h.h3.class("grp").children(group),
            shown
              .filter((effect) => effect.group === group)
              .map((effect) =>
                h.button
                  .key(effect.id)
                  .attr("type", "button")
                  .attr(
                    "aria-pressed",
                    active.has(effect.id) ? "true" : "false"
                  )
                  .class(active.has(effect.id) ? "fx active" : "fx")
                  .on(
                    "click",
                    edit(
                      scope.toggle(
                        effect.id,
                        effect.id === "overlay"
                          ? Option.getOrNull(decodeAsset(firstOverlay))
                          : null
                      )
                    )
                  )
                  .on(
                    "pointerenter",
                    EditorMessage.HoveredEffect({ effectId: effect.id })
                  )
                  .on(
                    "pointerleave",
                    EditorMessage.HoveredEffect({ effectId: null })
                  )
                  .children(
                    h.span.class("num").children(effectNumber(effect.id)),
                    " ",
                    h.span.children(effect.name),
                    active.has(effect.id) &&
                      h.span
                        .class("dot")
                        .attr("aria-hidden", "true")
                        .children("●")
                  )
              )
          )
      )
    );
};

export const looksList = (h: H, scope: LookScope) =>
  h.nav
    .attr("aria-label", "Looks")
    .class("looks")
    .children(
      PRESET_NAMES.map((preset) =>
        h.button
          .key(preset)
          .attr("type", "button")
          .class("preset")
          .on("click", edit(scope.preset(preset)))
          .children(preset)
      )
    );

const scopeName = (scope: LookScope) =>
  scope.clip === undefined
    ? "WHOLE FILM"
    : (scope.clip.source.file.split(".")[0] ?? scope.clip.source.file);

const scopeBar = (h: H, scope: LookScope, ownLook: EditValue | undefined) =>
  h.div
    .class("scope")
    .attr("role", "status")
    .attr("aria-label", "Look scope")
    .children(
      "EDITING LOOK OF ",
      h.b(scope.own ? `${scopeName(scope)} · OWN LOOK` : "WHOLE FILM"),
      ownLook !== undefined &&
        h.button
          .attr("type", "button")
          .attr("aria-pressed", scope.own ? "true" : "false")
          .class(scope.own ? "on" : "")
          .on("click", edit(ownLook))
          .children(scope.own ? "USE FILM LOOK" : "OWN LOOK")
    );

const chipThumb = (
  h: H,
  instance: EffectInstanceValue,
  overlays: readonly OverlaySummaryValue[]
) => {
  const url = Option.match(instance.overlay, {
    onNone: () => null,
    onSome: (id) =>
      overlays.find((overlay) => overlay.id === id)?.thumbnailUrl ?? null,
  });

  return url === null
    ? h.span.class("cthumb empty").attr("aria-hidden", "true")
    : h.img
        .attrs({ alt: "", decoding: "async", loading: "lazy", src: url })
        .class("cthumb");
};

export const chainChips = (
  h: H,
  scope: LookScope,
  selected: number | null,
  ownLook: EditValue | undefined,
  overlays: readonly OverlaySummaryValue[]
) => {
  const { look } = scope;
  const commit = (next: LookValue) => edit(scope.commit(next));

  return h.div.class("chainbar").children(
    h.ul
      .attr("aria-label", "Chain")
      .class("chain")
      .children(
        look.effects.map((instance) =>
          h.li
            .key(String(instance.uid))
            .class(
              [
                "chip",
                instance.effectId === "overlay" ? "ochip" : "",
                instance.uid === selected ? "sel" : "",
                instance.enabled ? "" : "off",
              ]
                .filter((name) => name !== "")
                .join(" ")
            )
            .draggable(
              { [CHIP_TYPE]: String(instance.uid) },
              {
                effectAllowed: "move",
              }
            )
            .dropTarget({ accepts: [CHIP_TYPE], dropEffect: "move" })
            .on("drop", ({ data }) => {
              const moved = Number(data[CHIP_TYPE]);

              const at = look.effects.indexOf(instance);

              return Number.isInteger(moved) && moved !== instance.uid
                ? commit(moveInstance(look, moved, at))
                : undefined;
            })
            .children(
              h.button
                .attr("type", "button")
                .class("pick")
                .attr(
                  "aria-pressed",
                  instance.uid === selected ? "true" : "false"
                )
                .attr(
                  "title",
                  instance.effectId === "overlay"
                    ? "Change the overlay video and its settings"
                    : "Change its settings"
                )
                .on("click", EditorMessage.ClickedChip({ uid: instance.uid }))
                .children(
                  instance.effectId === "overlay" &&
                    chipThumb(h, instance, overlays),
                  h.span.class("num").children(effectNumber(instance.effectId)),
                  " ",
                  chipLabel(instance),
                  instance.effectId === "overlay" &&
                    h.span
                      .class("caret")
                      .attr("aria-hidden", "true")
                      .children("▾")
                ),
              h.button
                .attr("type", "button")
                .class("x")
                .attr("aria-label", `Remove ${chipLabel(instance)}`)
                .on("click", commit(removeInstance(look, instance.uid)))
                .children("×")
            )
        )
      ),
    look.effects.length === 0 &&
      h.span
        .class("hint")
        .children("CLICK AN EFFECT TO ADD IT · DRAG TO REORDER"),
    scopeBar(h, scope, ownLook)
  );
};

export const effectDescription = (
  h: H,
  effectId: EffectIdValue | undefined
) => {
  if (effectId === undefined) {
    return h.div
      .class("desc")
      .children(
        h.b("TAPE DECK"),
        "Add clips from the footage panel, then click effects on the left to stack them. The chain runs left to right."
      );
  }

  const effect = EFFECTS_BY_ID[effectId];

  return h.div
    .class("desc")
    .children(
      h.b(`${effectNumber(effectId)} ${effect.name} · ${effect.group}`),
      effect.desc
    );
};

const decimals = (param: ParamSpec) => {
  if (param.type === "select" || param.step >= 1) {
    return 0;
  }

  return param.step < 0.1 ? 2 : 1;
};

const isSwitch = (param: ParamSpec) =>
  param.type === "select" &&
  param.options.length === 2 &&
  param.options[0] === "OFF";

const switchRow = (h: H, instance: EffectInstanceValue, param: ParamSpec) => {
  const on = (instance.params[param.key] ?? param.value) !== 0;

  return h.div
    .key(param.key)
    .class("param switch")
    .children(
      h.span.class("lab").children(h.span(param.label)),
      h.button
        .attr("type", "button")
        .attr("aria-label", param.label)
        .attr("aria-pressed", on ? "true" : "false")
        .class(on ? "on" : "")
        .on(
          "click",
          edit(
            Edits.SetEffectParam.make({
              key: param.key,
              uid: instance.uid,
              value: on ? 0 : 1,
            })
          )
        )
        .children(on ? "ON" : "OFF")
    );
};

const paramRow = (h: H, instance: EffectInstanceValue, param: ParamSpec) => {
  if (isSwitch(param)) {
    return switchRow(h, instance, param);
  }

  const value = instance.params[param.key] ?? param.value;
  const id = `param-${instance.uid}-${param.key}`;

  const control =
    param.type === "select"
      ? h.select
          .attr("id", id)
          .value(String(value))
          .on("change", ({ value: picked }) =>
            edit(
              Edits.SetEffectParam.make({
                key: param.key,
                uid: instance.uid,
                value: Number(picked),
              })
            )
          )
          .children(
            param.options.map((option, index) =>
              h.option.key(option).attr("value", String(index)).children(option)
            )
          )
      : h.input
          .attr("id", id)
          .attrs({
            max: String(param.max),
            min: String(param.min),
            step: String(param.step),
            type: "range",
          })
          .value(String(value))
          .on("input", ({ value: moved }) =>
            EditorMessage.MovedParam({
              key: param.key,
              uid: instance.uid,
              value: Number(moved),
            })
          )
          .on("change", ({ value: set }) =>
            edit(
              Edits.SetEffectParam.make({
                key: param.key,
                uid: instance.uid,
                value: Number(set),
              })
            )
          );

  return h.div
    .key(param.key)
    .class("param")
    .children(
      h.label
        .attr("for", id)
        .class("lab")
        .children(
          h.span(param.label),
          param.type === "select"
            ? null
            : h.span.class("v").children(value.toFixed(decimals(param)))
        ),
      control
    );
};

const overlayThumb = (h: H, overlay: OverlaySummaryValue | undefined) =>
  overlay?.thumbnailUrl === undefined
    ? h.span.class("othumb empty").attr("aria-hidden", "true")
    : h.img
        .attrs({
          alt: "",
          decoding: "async",
          loading: "lazy",
          src: overlay.thumbnailUrl,
        })
        .class("othumb");

const overlayTags = (overlay: OverlaySummaryValue) =>
  [
    overlay.blend,
    overlay.transparent ? "ALPHA" : "",
    overlay.greenScreen ? "KEY" : "",
    overlay.folder,
  ]
    .filter((part) => part !== "")
    .join(" · ");

const overlayPicker = (
  h: H,
  scope: LookScope,
  instance: EffectInstanceValue,
  overlays: OverlayChoices
) => {
  const id = `overlay-${instance.uid}`;
  const current = Option.getOrElse(instance.overlay, () => "");
  const chosen = overlays.list.find((overlay) => overlay.id === current);

  const shown = overlays.list.filter((overlay) =>
    overlayMatches(overlay, overlays.search)
  );

  const pick = (overlay: OverlaySummaryValue | null) =>
    edit(
      scope.commit(
        overlay === null
          ? setInstanceOverlay(scope.look, instance.uid, Option.none())
          : setInstanceOverlay(
              scope.look,
              instance.uid,
              decodeAsset(overlay.id),
              overlay
            )
      )
    );

  if (overlays.note !== null) {
    return h.div
      .class("param")
      .children(
        h.span.class("lab").children(h.span("SOURCE")),
        h.p.class("hint").attr("role", "status").children(overlays.note)
      );
  }

  return h.div.class("param osource").children(
    h.label.attr("for", id).class("lab").children(h.span("SOURCE")),
    h.div
      .class("ocurrent")
      .children(
        overlayThumb(h, chosen),
        h.span.children(
          h.span
            .class("oname")
            .children(current === "" ? "NO VIDEO" : assetName(current)),
          chosen === undefined
            ? null
            : h.span.class("otags").children(overlayTags(chosen))
        )
      ),
    h.input
      .attrs({
        autocomplete: "off",
        id,
        placeholder: `SEARCH ${overlays.list.length} VIDEOS`,
        type: "search",
      })
      .class("filter")
      .value(overlays.search)
      .on("input", ({ value }) =>
        EditorMessage.UpdatedOverlaySearch({ text: value })
      ),
    h.ul
      .attr("aria-label", "Overlay videos")
      .class("olist")
      .onMount(
        ChosenInView({ chosen: current }).pipe(Mount.map(() => Component.noop))
      )
      .children(
        overlays.search.trim() === "" &&
          h.li.key("none").children(
            h.button
              .attr("type", "button")
              .attr("aria-pressed", current === "" ? "true" : "false")
              .class(current === "" ? "oitem on" : "oitem")
              .on("click", pick(null))
              .children(
                h.span.class("othumb empty").attr("aria-hidden", "true"),
                h.span.children(h.span.class("oname").children("NO VIDEO"))
              )
          ),
        shown.map((overlay) =>
          h.li.key(overlay.id).children(
            h.button
              .attr("type", "button")
              .attr("aria-pressed", overlay.id === current ? "true" : "false")
              .attr("title", overlay.id)
              .class(overlay.id === current ? "oitem on" : "oitem")
              .on("click", pick(overlay))
              .children(
                overlayThumb(h, overlay),
                h.span.children(
                  h.span.class("oname").children(overlay.name),
                  h.span.class("otags").children(overlayTags(overlay))
                )
              )
          )
        ),
        shown.length === 0 &&
          h.li.key("nothing").class("hint").children("NO VIDEO MATCHES")
      )
  );
};

export const paramsPanel = (
  h: H,
  scope: LookScope,
  selected: number | null,
  overlays: OverlayChoices
) => {
  const { look } = scope;
  const commit = (next: LookValue) => edit(scope.commit(next));
  const instance = selected === null ? undefined : findInstance(look, selected);

  if (instance === undefined) {
    return h.section
      .attr("aria-label", "Parameters")
      .children(
        h.h2.class("hdr").children("PARAMETERS"),
        h.p
          .class("hint")
          .children("CLICK A CHIP TO CHANGE ITS SETTINGS OR OVERLAY VIDEO")
      );
  }

  return h.section.attr("aria-label", "Parameters").children(
    h.h2.class("hdr").children(effectLabel(instance.effectId)),
    instance.effectId === "overlay" &&
      overlayPicker(h, scope, instance, overlays),
    EFFECT_PARAMS[instance.effectId]
      .filter((param) => isParamShown(param, instance.params))
      .map((param) => paramRow(h, instance, param)),
    h.div.class("pbtns").children(
      h.button
        .attr("type", "button")
        .class(instance.enabled ? "" : "on")
        .on(
          "click",
          commit(setInstanceEnabled(look, instance.uid, !instance.enabled))
        )
        .children(instance.enabled ? "BYPASS" : "BYPASSED"),
      h.button
        .attr("type", "button")
        .on("click", commit(resetInstance(look, instance.uid)))
        .children("RESET"),
      h.button
        .attr("type", "button")
        .on("click", commit(removeInstance(look, instance.uid)))
        .children("REMOVE")
    )
  );
};
