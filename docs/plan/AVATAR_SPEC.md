# Avatar spec: constellation wizard

Supporting document for [REDESIGN_PLAN.md](REDESIGN_PLAN.md) and decision **D22**. This is a plan for a parallel asset track. It does not start modelling, rendering or app work, and it does not spend paid credits.

The owner supplied a square reference still on 30 November 2026, 21:59 (Europe/London), and asked for it to be the app avatar with **pixel-perfect matching 3D animation**. The file is stored at [assets/avatar_reference.webp](assets/avatar_reference.webp) (1600×1600, 1:1). This document describes that still from the briefing given with it; exact colours and proportions are to be **sampled from the file in Blender**, not guessed here.

**Do not ship the reference, or a 3D derivative of it, in the app until the owner confirms the source and the rights (Q10).** A placeholder orb can ship in Phase 6 in the meantime.

## 1. What we are matching

A slightly stylised, photoreal (Pixar-like) head-and-shoulders portrait on a near-black background (about `#060608`).

- A kind, smiling elderly wizard; light blue-grey eyes; warmly toned, deeply wrinkled skin.
- Bushy white eyebrows, long wavy white-grey hair, and a long flowing white beard that reaches the chest.
- A deep navy velvet pointed hat, tip bent to the right, with a small gold crescent-moon-and-star charm hanging from the tip.
- A navy hooded velvet robe.
- Hat and robe trim embroidered in glowing gold (roughly `#d4a64a`) Elder Futhark-style runes, constellation line patterns and circuit-like gold traces. These are **emissive**.
- In his left hand (frame left), a carved, twisted wooden staff with leaf carvings and engraved runes, holding a clear glass orb at the top. The orb is filled with tiny constellation stars. A gold sparkle trail spirals up out of it.
- Lighting: a soft warm key from the front, a slight rim light, and the orb as a local warm light source.

The silhouette must stay readable at menu-bar and chat-header sizes: hat tip and charm, beard mass, staff and orb on frame left.

### Approximate palette

Sample every value from the reference in Blender (an emitted colour ramp and a few patches on hat, robe, gold, skin, hair, orb and background). Until that is done, treat these as labels only:

| Role | Approximate starting point | Sample in Blender |
|---|---|---|
| Background | about `#060608` | Yes |
| Gold embroidery / trail | about `#d4a64a` | Yes, plus the emissive strength |
| Navy velvet (hat and robe) | deep navy; do not invent a hex here | Yes |
| Skin | warm, wrinkled; SSS | Yes |
| Hair, brows, beard | white to cool grey | Yes |
| Eyes | light blue-grey | Yes |
| Staff wood | carved warm wood | Yes |
| Orb glass and stars | clear glass, tiny warm stars | Yes |

### Materials

| Element | Approach in Blender |
|---|---|
| Hat and robe | Velvet: high sheen falloff, low roughness in the nap, dark navy albedo. |
| Rune / constellation / circuit trim | Separate emissive material (or an emission map) in gold. Visible in the dark; does not blow out the velvet. |
| Hair, brows, beard | Curve hair / groom, not a texture card if we can avoid it on the hero LODs. White-grey, slightly wavy. |
| Skin | Principled skin with SSS, wrinkle displacement or a high-frequency normal, warm key response. |
| Staff | Carved wood: base colour, roughness variation, leaf and rune engravings as geometry or a tight normal. |
| Orb | Glass (transmission, IOR ~1.5, slight thickness). Internal star particles or a small point-instanced field. |
| Sparkle trail | A spiral of gold sparkles leaving the orb; in renders this is particles or a ribbon; at runtime it can be a lighter overlay (section 3). |

## 2. 3D pipeline aimed at a measured "pixel-perfect" match

"**Pixel perfect**" here is a **measured target plus owner sign-off**, not a literal guarantee that every pixel will match a 2D still once the character is rigged, lit in motion, or shown at a different size. A posed still can get very close; animation, visemes and realtime lighting will always drift a little. The hero frame is the contract.

### 2.1 Build steps

1. **Lock the reference.** Keep [assets/avatar_reference.webp](assets/avatar_reference.webp) as the only hero still. Do not redraw it "for convenience".
2. **Optional image-to-3D starter mesh**, free options first, on **Colab L4** (never T4): for example Hunyuan3D or TRELLIS, used only as a block-out. The starter will not match hair, embroidery, the orb interior or the staff well; those are modelled or groomed by hand. Do not use a paid meshing API unless the owner approves the spend. Do not use Fab or MetaHuman assets as this avatar (standing licence rule).
3. **Hero model in Blender 5.x**, built against the reference: head, hat, robe, staff, orb, charm. Hair and beard as **curves**. Embroidery as geo or a tight texture with a matching emissive map.
4. **Camera match** (fSpy or an equivalent Blender camera solve): focal length, position and framing so a 1:1 render lines up with the 1600×1600 still.
5. **Lighting match:** warm key, soft fill, rim, and the orb as a local source. Background near-black as in the still.
6. **Face rig:** **ARKit 52** blendshapes, so the same viseme set works on macOS and iOS. A simple neck and hat-charm bone; the staff can be mostly locked in the hero framing.
7. **Renders on Colab L4** (Cycles or the engine we confirm in the asset kickoff), same resolution as the reference for the hero-frame check, then the runtime frame sizes in section 3.
8. **Overlay diff** of the hero-frame render against the reference (section 2.2). Iterate materials, camera and light until the numbers are met **and** the owner signs off.
9. **State loops and viseme turns** (section 3) from the signed-off hero scene, not from a second model.

### 2.2 Hero-frame acceptance numbers

Compare a 1600×1600 render (same framing, no motion) to `avatar_reference.webp`, converted to a linear or matched colour space so the format (WebP vs EXR/PNG) does not fake the score.

| Metric | Target | Role |
|---|---|---|
| **SSIM** | **≥ 0.90** on the full frame; also report a face-only crop | Structural match |
| **LPIPS** (Alex backbone, unless we standardise on another in the kickoff) | **≤ 0.12** on the full frame | Perceptual match |
| Overlay / flipbook | A 50/50 and a difference heat map, shown to the owner | Human check |
| Owner sign-off | Required | The numbers do not replace his eye |

If SSIM is met but the gold embroidery, the orb trail or the smile feels wrong, we keep iterating. If we cannot reach the numbers after a reasonable number of lighting and material passes, we stop and show the best overlay rather than lowering the target in silence.

## 3. Runtime on iOS and macOS

The persona lives in the shared Swift package (D21). It must be comfortable on an **8 GB Mac mini** (two local agents may already be running) and on an iPhone battery. A full photoreal groom, SSS, glass and particles in realtime is the expensive path.

| Option | What it is | Quality vs the still | RAM / battery | Lip-sync | Verdict |
|---|---|---|---|---|---|
| **(a) Realtime RealityKit USDZ, with LODs** | A live 3D mesh in the app, lit on device | Hard to hit the hero-frame look (hair, velvet, glass, trail) | Highest. Risky on 8 GB and on iPhone | Native ARKit 52 | Not the default |
| **(b) Pre-rendered state loops** | HEVC-with-alpha loops for each state, authored in Blender / Colab L4, plus a **realtime orb glow / trail overlay** driven by voice amplitude | Best chance of a pixel-matched look; the overlay is the only live 3D/2D effect | Low: a few short movies and a small overlay | Viseme frames or short viseme loops, timed from TTS | Strong, but speaking can look like a flipbook if we under-author visemes |
| **(c) Hybrid** | **(b) for the character**, **(a)-style only for the orb** (and a later low-LOD mesh if we ever need a free camera) | Hero quality in the default view; orb stays alive | Low to medium | Same as (b) | **Recommended** |

**Recommendation: (c), with (b) doing the heavy lifting.** Pre-rendered, pixel-matched loops keep the wizard looking like the still, stay light on an 8 GB Mac mini and an iPhone, and still let the orb react live to thinking, working and voice amplitude. A full realtime USDZ character can be revisited later as an optional skin; it is not what we ship first.

### 3.1 State machine

Map to agent events. Keep the **orb** as the thinking / working indicator (brighten, spin the sparkle trail, pulse with amplitude). The face stays close to the hero smile unless speaking or in error.

| State | Agent event | Motion (pre-rendered loop) | Orb overlay |
|---|---|---|---|
| Idle | App open, nothing in flight | Slow breath, slight beard / charm drift, blink | Dim, slow sparkle |
| Listening | Live capture or push-to-talk | A small attention lean; eyes engage | A gentle pulse on mic amplitude |
| Thinking | Model or tool step in progress | Still face, light hat or eye dart | **Primary indicator:** brighter, trail spins |
| Speaking | TTS or Live playback | Visemes + light head motion | Trail and glow follow **voice amplitude** |
| Working | Background task or Mac job running | Distinct busy loop (not the same as thinking) | Fast trail; maybe a circuit shimmer on the trim |
| Success | A task or send finished well | A short one-shot, then back to idle | A brief gold bloom |
| Error | A failed turn or a blocked action | A short one-shot, then idle or waiting | Cool or flatten the glow; never alarming in a way that looks broken |

Pause all loops when the window is hidden. One shared asset pack for macOS and iOS (and a still or a short Lottie/CSS stand-in on the web if needed).

### 3.2 Lip-sync

- Author **ARKit 52** shapes on the Blender rig, even though the default runtime is pre-rendered, so we can bake viseme frames and still have a path to RealityKit later.
- For speaking loops, bake a compact viseme set (the usual standard set is enough: silence, PP, FF, TH, DD, KK, CH, SS, NN, RR, AA, E, IH, OH, OU).
- Drive them from **TTS viseme or word timings** (and from Live playback amplitude plus timings when the Live API gives them). Cross-fade the pre-rendered viseme plates, or play a short viseme loop, rather than generating a new Veo clip per utterance.
- If timings are missing, fall back to amplitude-driven jaw and a generic smile; do not invent false lip-sync.

### 3.3 Optional Veo

**Image-to-video on Vertex Veo is only for motion concept references** (how the beard drifts, how the trail spirals). Those clips are not the runtime persona, are not the hero-frame contract, and are not used as the lip-sync source. Each concept clip is a short, approved generation on the monthly Ultra credit if Phase 0 has confirmed coverage (D20). They stay out of the app bundle unless the owner later asks to use one as a trailer.

## 4. Phase placement, effort and cost

This is a **parallel avatar asset track**. It must not block Phases 0–5, or the Phase 6 app shell.

| When | What |
|---|---|
| Phase 6, first ship | The **placeholder orb** already in D21, hooked to the five original states (idle, listening, thinking, speaking, working). Success and error can be overlay colours on that orb. |
| Parallel asset track (can start after rights are confirmed) | Hero model, camera and light match, overlay diffs, owner sign-off on the still. |
| Phase 6 polish / Phase 8 voice | Replace the placeholder with the signed-off loops, visemes, success/error one-shots, and the live orb overlay. |

**Effort (one implementer, Colab L4 for renders, no paid meshing unless approved):**

- Hero-frame match (model, groom, camera, light, first overlay diffs): about **3–5 days**.
- ARKit 52, state loops, viseme bakes, HEVC-with-alpha pack: about **1–2 further weeks**.
- App integration in the shared Swift package: about **2–4 days**, after the pack exists.

**Cost: near zero** on the Ultra plan if we stay on Colab L4 compute units and (optional, approved) Vertex Veo concept clips on the monthly Cloud credit. Blender is free. There is no realtime Rive licence cost if we ship pre-rendered loops. Ask before any paid image-to-3D API, and before a Veo batch.

**Performance budget** (same spirit as D21): under about 50 MB extra RAM for the pack plus overlay, well under 10% GPU while idle, paused when hidden. Confirm on the Mac mini and on an iPhone.

## 5. Open question

**Q10. Source and rights.** Where did the reference image come from, and do we have the rights to use it — and a closely matching 3D and animated derivative — in the shipped iOS, macOS and web apps? Work on the asset track waits on a clear yes. The file can stay in the private plan folder in the meantime.

Other leftover design inputs from D21 that this still does not answer: the assistant's **name**, and any **Live voice** preference.

## 6. Related tests

See [ACCEPTANCE_TESTS.md](ACCEPTANCE_TESTS.md) A6.13 (placeholder orb), A8.13 (hero-frame metrics and sign-off), A8.14 (state loops and orb overlay on device).
