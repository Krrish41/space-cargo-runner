/** One triangle that covers the whole canvas. */
export const VERTEX = `
attribute vec2 corner;
void main() { gl_Position = vec4(corner, 0.0, 1.0); }`;

/**
 * Lights the hangar. All places are in pixels of the canvas, with y pointing down.
 * Green lamps in the pictures take the colour of the ship's skin.
 */
export const FRAGMENT = `
precision highp float;
uniform sampler2D plate, ship, title;
uniform vec2 size, pointer, lamp, plateAt, plateSize, gate, gateHalf, shipAt, shipSize, titleAt, titleSize;
uniform vec3 color, hullFrom, hullTo, shine;
uniform float painted, time, floorAt, roll, zoom, launch, thrust, titleOn, dim, power;

const vec3 LUMA = vec3(0.3, 0.59, 0.11);
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

/** Turns what is green in a picture into light of the skin's colour. */
vec3 relit(vec3 picture, float strength, out float glow) {
  glow = max(0.0, picture.g - max(picture.r, picture.b) * 1.08);
  return mix(picture, vec3(min(picture.r, picture.b)), min(1.0, glow * 5.0)) + color * glow * strength;
}

float stars(vec2 p, float cell, float amount) {
  vec2 id = floor(p / cell);
  float seed = hash(id);
  vec2 place = (vec2(hash(id + 3.1), hash(id + 7.7)) * 0.7 + 0.15) * cell;
  float near = length(p - id * cell - place);
  float shine = 0.65 + 0.35 * sin(time * (0.8 + seed * 2.0) + seed * 40.0);
  return step(1.0 - amount, seed) * shine * smoothstep(cell * 0.055, 0.0, near);
}

vec3 sky(vec2 p) {
  float unit = gateHalf.y / 200.0;
  vec2 far = p - pointer * 10.0 * unit;
  vec3 light = vec3(0.75, 0.9, 1.0) * (stars(far + vec2(time * 1.5, 0.0), 16.0 * unit, 0.35) * 0.7 + stars(far * 0.8, 34.0 * unit, 0.3));
  vec2 world = (far - gate - gateHalf * vec2(-0.62, 0.95)) / (gateHalf.y * 0.95);
  float edge = length(world);
  float day = clamp(dot(vec3(world, sqrt(max(0.0, 1.0 - edge * edge))), normalize(vec3(0.75, -0.75, 0.18))), 0.0, 1.0);
  vec3 ground = mix(vec3(0.01, 0.03, 0.07), vec3(0.16, 0.42, 0.62), day) * (0.85 + 0.15 * sin(world.y * 22.0 + sin(world.x * 7.0) * 2.0));
  light = mix(light, ground, smoothstep(1.0, 0.985, edge));
  light += vec3(0.25, 0.65, 1.0) * exp(-abs(edge - 1.0) * 16.0) * smoothstep(0.6, -0.8, world.y - world.x) * 0.8;
  return light + vec3(0.02, 0.05, 0.12) * (1.0 - length((p - gate) / gateHalf) * 0.5);
}

vec2 titleLight(vec2 p) {
  vec2 at = (p - titleAt) / titleSize;
  if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0) return vec2(0.0);
  // The tubes come on one after the other, and one of them is never quite steady.
  float tube = floor(at.x * 18.0);
  float on = smoothstep(0.0, 0.12, titleOn * 1.6 - hash(vec2(tube, 2.0)) - 0.1);
  if (on < 1.0) on *= step(0.45, hash(vec2(tube, floor(time * 24.0))));
  if (tube == 13.0) on *= 0.86 + 0.14 * step(0.08, hash(vec2(floor(time * 9.0), 5.0)));
  return texture2D(title, at).rg * on;
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y);
  vec2 q = gate + (p - gate) / zoom;
  // What is far from the gate is close to the visitor and moves more.
  q += pointer * plateSize.y * 0.012 * (0.15 + 2.2 * length((q - gate) / plateSize.y));

  float ground = clamp((q.y - floorAt) / (plateAt.y + plateSize.y - floorAt), 0.0, 1.0);
  vec2 uv = (q - plateAt) / plateSize;
  vec3 raw = texture2D(plate, uv).rgb;
  float bright = dot(raw, LUMA);
  float glow;
  vec3 light = relit(raw, 1.25, glow);
  // Runway lights run towards the gate.
  if (ground > 0.0) light += color * glow * 2.4 * pow(0.5 + 0.5 * sin(1.4 / (ground + 0.09) + time * 5.0), 6.0);
  light *= mix(0.25, 1.0, power);

  // The lamp in the visitor's hand.
  float reach = length(q - lamp) / plateSize.y;
  vec2 step1 = vec2(1.6) / plateSize;
  vec2 slope = vec2(dot(texture2D(plate, uv + vec2(step1.x, 0.0)).rgb, LUMA), dot(texture2D(plate, uv + vec2(0.0, step1.y)).rgb, LUMA)) - bright;
  float facing = clamp(0.6 + dot(slope * 14.0, normalize(lamp - q + 0.01)), 0.0, 2.2);
  light += raw * vec3(0.95, 1.0, 1.1) * facing * 2.6 * exp(-reach * reach * 26.0) * power;

  vec2 from = abs(q - gate) / gateHalf;
  float outline = max(max(from.x, from.y), (from.x + from.y) / 1.52);
  float open = smoothstep(1.02, 0.97, outline) * smoothstep(0.1, 0.03, bright);
  light = mix(light, sky(q), open);
  light += color * 0.10 * exp(-max(0.0, outline - 1.0) * 2.6) * (1.0 - open) * power;

  // The name hangs in front of the gate, and the wet floor repeats it.
  vec2 sign = titleLight(q);
  light = mix(light, vec3(1.35), sign.r) + color * sign.g * (1.0 - sign.r) * 1.35;
  if (ground > 0.0) {
    vec2 wet = vec2(q.x + (bright - 0.15) * 60.0 * ground, floorAt - (q.y - floorAt) * 0.8);
    light += (vec3(0.8) * titleLight(wet).r + color * titleLight(wet).g) * (0.10 + bright) * (1.0 - ground) * 0.9;
  }

  float unit = shipSize.x;
  vec2 below = (p - shipAt - vec2(0.0, shipSize.y * 0.62)) / (shipSize * vec2(0.52, 0.16));
  float under = exp(-dot(below, below));
  light *= 1.0 - 0.75 * under * (1.0 - launch);
  light += color * exp(-dot(below, below) * 0.7) * (0.05 + bright) * 0.9 * (0.4 + thrust);

  float c = cos(roll), s = sin(roll);
  vec2 turned = mat2(c, s, -s, c) * (p - shipAt);
  vec2 at = turned / shipSize + 0.5;
  if (at.x > 0.0 && at.y > 0.0 && at.x < 1.0 && at.y < 1.0) {
    vec4 hull = texture2D(ship, at);
    if (hull.a > 0.0) {
      vec2 near = 2.0 / vec2(1020.0, 664.0);
      float here = dot(hull.rgb, LUMA);
      vec2 bump = vec2(dot(texture2D(ship, at + vec2(near.x, 0.0)).rgb, LUMA), dot(texture2D(ship, at + vec2(0.0, near.y)).rgb, LUMA)) - here;
      vec3 normal = normalize(vec3(-bump * 5.0 + vec2((at.x - 0.5) * 1.1, (at.y - 0.45) * 0.7), 1.0));
      vec3 towards = vec3(lamp - p, unit * 0.28) / unit;
      float lit = max(0.0, dot(normal, normalize(towards))) / (0.35 + dot(towards, towards) * 2.6);
      vec3 half1 = normalize(normalize(towards) + vec3(0.0, 0.0, 1.0));
      float lamps;
      vec3 body = relit(hull.rgb, 1.7, lamps);
      // A bought paint: two colours drift over the metal, and a light runs along it from time to time.
      if (painted > 0.0) {
        float flow = 0.5 + 0.5 * sin(at.x * 3.4 + at.y * 5.2 + here * 2.5 + sin(at.y * 4.0 - time * 0.31) * 1.3 + time * 0.55);
        vec3 coat = mix(hullTo, hullFrom, flow) * (0.10 + 1.75 * here);
        float run = fract(time * 0.16) * 2.4 - 0.7;
        float streak = exp(-pow((at.y + abs(at.x - 0.5) * 0.55 - run) * 9.0, 2.0));
        coat += shine * streak * (0.10 + 1.3 * here);
        body = mix(body, coat, painted * 0.86 * (1.0 - min(1.0, lamps * 5.0)));
      }
      body = body * (0.52 + 1.15 * lit) + vec3(0.8, 0.92, 1.0) * pow(max(0.0, dot(normal, half1)), 34.0) * lit * 0.4 * (0.2 + here);
      // Light of the gate from ahead, and of the sign from above.
      body += (color * 0.10 + vec3(0.03, 0.05, 0.07)) * smoothstep(0.75, 0.0, at.y) * (0.4 + here * 2.0);
      body *= mix(0.35, 1.0, power);
      light = mix(light, body, hull.a);
      open *= 1.0 - hull.a;
    }
  }

  // Two big nozzles and two small ones. Their light also shines where the hangar is already gone.
  vec3 flames = vec3(0.0);
  for (int i = 0; i < 4; i += 1) {
    float side = i == 0 || i == 2 ? -1.0 : 1.0;
    bool small = i > 1;
    vec2 nozzle = shipAt + mat2(c, -s, s, c) * (vec2(side * (small ? 0.242 : 0.1446), small ? 0.346 : 0.404) * shipSize);
    float away = length((p - nozzle) * vec2(1.0, 0.86)) / (unit * (small ? 0.030 : 0.052));
    float beat = 0.88 + 0.12 * sin(time * 31.0 + float(i) * 2.1) * sin(time * 17.0);
    float fire = thrust * beat * power;
    flames += color * exp(-away * away * 0.55) * (0.25 + 1.5 * fire) + color * fire * 0.42 / (1.0 + away * away * 0.55);
    flames += vec3(1.0) * exp(-away * away * 1.7) * fire * fire * 1.1;
  }

  // Dust in the air shows where the light is.
  vec2 drift = p + vec2(sin(time * 0.2) * 20.0, -time * 9.0);
  light += vec3(0.8, 0.95, 1.0) * stars(drift, size.y / 11.0, 0.35) * 0.35 * (0.25 + 1.6 * exp(-reach * reach * 18.0));

  vec2 corner = p / size - 0.5;
  light *= (1.0 - dot(corner, corner) * 0.75) * (1.0 - dim);
  light += (hash(p + fract(time)) - 0.5) / 160.0;

  // On the way out, the sky of the game takes over, and then its ship.
  float end = 1.0 - smoothstep(0.8, 1.0, launch);
  float seen = (1.0 - open * smoothstep(0.05, 0.4, launch)) * end;
  gl_FragColor = vec4(clamp(light, 0.0, 1.0) * seen + flames * end * (1.0 - dim), seen);
}`;
