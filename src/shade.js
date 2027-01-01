// How everything that is not sky or water is lit: one sun, and the light of the sky. The sun is taken away by soft shadows
// close by, by the mountains further off and by the clouds; the sky's light is dimmer down in a valley. This is written
// into the building blocks of three's own materials, so cars, houses, trees and rock all follow the same rules.
import * as THREE from 'three';
import { relief, TOP } from './relief.js';
import { U } from './gpu.js';

export const lit = {
  uCave: U(new THREE.Vector4(.6, .58, .55, 0)), // the even light of lamps below ground, and how far it has taken the place of sun and sky
  uMir: U(0), uHazeK: U(1 / 26000), // 1 while the mirror image in the water is drawn (or when there is no haze pass): a plain haze is mixed in then
  uCSh: U(null), uCShO: U(new THREE.Vector4(0, 0, 0, 0)), uSunS: U(new THREE.Vector4(0, 0, 1e5, 2e5)), // shadow of the clouds: picture, where it lies and how strong, slant of the sun and height of the clouds
  uShK: U(new THREE.Vector4(6, 3, 0, 0)), // turns depth in the two shadow maps into width of half-shadow
};

const C = THREE.ShaderChunk, swap = (k, a, b) => { if (!C[k].includes(a)) throw new Error('shader ' + k + ': ' + a.slice(0, 60)); C[k] = C[k].replace(a, () => b); };
C.fog_pars_fragment += '\nuniform float uMir;';
C.fog_fragment = `#ifdef USE_FOG
  if ( uMir > .5 ) gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, 1. - exp( - fogDensity * max( vFogDepth, 0. ) ) );
#endif`;
C.lights_pars_begin += `
  ${TOP}
  uniform sampler2D uCSh; uniform vec4 uCShO, uSunS, uCave;
  // how much of the sun (x) and of the open sky (y) reaches w past mountains and clouds
  #ifdef LAND_KNOWN
  #define LAND float f = gLandF; vec4 l = gLand;
#else
  #define LAND float f; vec4 l = topAt( w.xz, f );
#endif
  vec2 lightAt( vec3 w ) { LAND w.y = max( w.y, l.r ); float s = hillSun( w.y + mix( 16., 2., f ), l.g, f ); vec2 q = ( w.xz + uSunS.xy * w.y - uCShO.xy ) * uCShO.z, e = abs( q - .5 );
    s *= mix( 1., texture2D( uCSh, q ).r, uCShO.w * smoothstep( .5, .44, max( e.x, e.y ) ) * smoothstep( uSunS.w, uSunS.z, w.y ) ); return vec2( s, mix( mix( 1., l.a, .85 ), 1., smoothstep( 0., 70., w.y - l.r ) ) ); }`;
// Soft shadows: first see how far away the thing is that casts the shadow, then blur by as much as the sun's disc would
C.shadowmap_pars_fragment += `
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  uniform vec4 uShK;
  float softShadow( sampler2D m, vec4 c, float bias, float texel, float k ) {
    c.xyz /= c.w; c.z += bias; if ( c.z > 1. || any( lessThan( c.xy, vec2( 0. ) ) ) || any( greaterThan( c.xy, vec2( 1. ) ) ) ) return 1.;
    float a = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( .06711056, .00583715 ) ) ) ) * 6.2831853, s = 0., n = 0.;
    for ( int i = 0; i < 11; i ++ ) { float t = a + float( i ) * 2.399963, d = unpackRGBAToDepth( texture2D( m, c.xy + vec2( cos( t ), sin( t ) ) * texel * ( i < 6 ? .5 + float( i ) * .42 : 1.2 * float( i ) - 5.2 ) ) ); if ( d < c.z ) { s += d; n += 1.; } } // densely close by, so that not even a wire slips through, and a few further out
    if ( n < .5 ) return 1.; float w = clamp( ( c.z - s / n ) * k, texel * 1.5, texel * 7. ), l = 0.; c.z -= w * .02;
    for ( int i = 0; i < 18; i ++ ) { float t = a + float( i ) * 2.399963; l += step( c.z, unpackRGBAToDepth( texture2D( m, c.xy + vec2( cos( t ), sin( t ) ) * sqrt( ( float( i ) + .5 ) / 18. ) * w ) ) ); } return smoothstep( 0., 1., l / 18. ); }
#endif`;
// Two shadow maps for the one sun: a sharp one round the player and a wide one for the rest of the view. The second light
// only exists to own that second map; it is black.
swap('lights_fragment_begin', '#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )', `vec3 wLit = cameraPosition + ( vec4( - vViewPosition, 0. ) * viewMatrix ).xyz; vec2 gLit = uCave.w < 1. ? lightAt( wLit ) : vec2( 0. ); gLit.x *= 1. - uCave.w;
#if ( NUM_DIR_LIGHTS > 0 ) && defined( RE_Direct )`);
swap('lights_fragment_begin', '#if defined( USE_SHADOWMAP ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )', `#if UNROLLED_LOOP_INDEX == 0
		directLight.color *= gLit.x;
		#endif
		#if defined( USE_SHADOWMAP ) && ( NUM_DIR_LIGHT_SHADOWS > 1 ) && ( UNROLLED_LOOP_INDEX == 0 )
		if ( receiveShadow && gLit.x > .002 ) { vec3 c0 = vDirectionalShadowCoord[ 0 ].xyz / vDirectionalShadowCoord[ 0 ].w; float k = smoothstep( .40, .485, max( abs( c0.x - .5 ), abs( c0.y - .5 ) ) );
			float s0 = k < 1. ? softShadow( directionalShadowMap[ 0 ], vDirectionalShadowCoord[ 0 ], directionalLightShadows[ 0 ].shadowBias, 1. / directionalLightShadows[ 0 ].shadowMapSize.x, uShK.x ) : 1.;
			float s1 = k > 0. ? softShadow( directionalShadowMap[ 1 ], vDirectionalShadowCoord[ 1 ], directionalLightShadows[ 1 ].shadowBias, 1. / directionalLightShadows[ 1 ].shadowMapSize.x, uShK.y ) : 1.;
			directLight.color *= mix( s0, s1, k ); }
		#elif defined( USE_SHADOWMAP ) && ( NUM_DIR_LIGHT_SHADOWS < 2 ) && ( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS )`);
swap('lights_fragment_begin', `RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
	}
	#pragma unroll_loop_end
#endif
#if ( NUM_RECT_AREA_LIGHTS`, `#if UNROLLED_LOOP_INDEX == 0
		RE_Direct( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
		#endif
	}
	#pragma unroll_loop_end
#endif
#if ( NUM_RECT_AREA_LIGHTS`);
// The sky lights every material the same way, whether it can mirror or not; only the mirroring comes from the environment map
swap('lights_fragment_maps', 'iblIrradiance += getIBLIrradiance( geometryNormal );', '');
C.lights_fragment_maps = '#if defined( RE_IndirectDiffuse )\n\tirradiance = mix( irradiance * gLit.y, uCave.rgb * 3.14159, uCave.w );\n#endif\n' + C.lights_fragment_maps + '\n#if defined( RE_IndirectSpecular )\n\tradiance = mix( radiance * mix( gLit.y, 1., .3 ), uCave.rgb * .4, uCave.w ); clearcoatRadiance = mix( clearcoatRadiance * mix( gLit.y, 1., .3 ), uCave.rgb * .4, uCave.w );\n#endif';

// Every material gets these values, on top of whatever it adds itself
const P = THREE.Material.prototype, hook = function (sh, r) { if (!this.isShaderMaterial) Object.assign(sh.uniforms, lit, relief); this._own?.call(this, sh, r); };
Object.defineProperty(P, 'onBeforeCompile', { configurable: true, get() { return hook; }, set(f) { this._own = f; } });
P.customProgramCacheKey = function () { return this._own ? this._own.toString() : ''; };
