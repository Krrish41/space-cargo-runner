/**
 * Only the parts of Phaser this game uses. The whole library is 373 KB compressed,
 * this is about 210 KB.
 *
 * vite.config.ts puts this file in place of `phaser` in every build. The dev server
 * uses the full library, so after using a new part of Phaser run the browser tests:
 * they play the real build and fail if something is missing here.
 */
// Must come first: the parts of the renderer need each other, and only this order works.
import 'phaser-src/renderer/index.js';
import CONST from 'phaser-src/const.js';
import CoreEvents from 'phaser-src/core/events/index.js';
import Game from 'phaser-src/core/Game.js';
import Color from 'phaser-src/display/color/index.js';
import KeyCodes from 'phaser-src/input/keyboard/keys/KeyCodes.js';
import BlendModes from 'phaser-src/renderer/BlendModes.js';
import Scale from 'phaser-src/scale/index.js';
import SceneEvents from 'phaser-src/scene/events/index.js';
import Scene from 'phaser-src/scene/Scene.js';

// These register themselves as plugins, factories and loaders of a scene.
import 'phaser-src/cameras/2d/index.js';
import 'phaser-src/data/DataManagerPlugin.js';
import 'phaser-src/events/EventEmitter.js';
import 'phaser-src/gameobjects/DisplayList.js';
import 'phaser-src/gameobjects/GameObjectCreator.js';
import 'phaser-src/gameobjects/GameObjectFactory.js';
import 'phaser-src/gameobjects/UpdateList.js';
import 'phaser-src/gameobjects/graphics/GraphicsCreator.js';
import 'phaser-src/gameobjects/graphics/GraphicsFactory.js';
import 'phaser-src/gameobjects/image/ImageFactory.js';
import 'phaser-src/gameobjects/particles/ParticleEmitterFactory.js';
import 'phaser-src/gameobjects/text/TextFactory.js';
import 'phaser-src/input/index.js';
import 'phaser-src/input/keyboard/index.js';
import 'phaser-src/loader/LoaderPlugin.js';
import 'phaser-src/loader/filetypes/ImageFile.js';
import 'phaser-src/scene/ScenePlugin.js';
import 'phaser-src/time/Clock.js';
import 'phaser-src/tweens/TweenManager.js';

export default {
  AUTO: CONST.AUTO,
  BlendModes,
  Core: { Events: CoreEvents },
  Display: { Color },
  Game,
  Input: { Keyboard: { KeyCodes } },
  Scale: { ...Scale, RESIZE: Scale.ScaleModes.RESIZE },
  Scene,
  Scenes: { Events: SceneEvents },
};