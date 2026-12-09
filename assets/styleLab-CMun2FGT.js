import{M as C,O as Ae,B as De,F as be,S as q,U as ce,V as k,W as ne,H as le,N as ke,C as Le,a as P,b as Z,A as ze,c as ee,R as He,d as Ie,e as Ue,L as Ne,f as We,g as Ge,h as Ee,i as Oe,j as Ye,k as Ve,l as z,m as $,n as fe,G as Qe,o as K,P as te,p as Me,q as ye,D as Ce,r as xe,s as Be,t as Fe,u as qe,I as $e,v as Ke,w as je,x as Xe,y as Je,z as Ze,E as et,J as tt,K as st,Q as it,T as ot}from"./GLTFLoader-DLwgufXW.js";const he={name:"CopyShader",uniforms:{tDiffuse:{value:null},opacity:{value:1}},vertexShader:`

		varying vec2 vUv;

		void main() {

			vUv = uv;
			gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );

		}`,fragmentShader:`

		uniform float opacity;

		uniform sampler2D tDiffuse;

		varying vec2 vUv;

		void main() {

			vec4 texel = texture2D( tDiffuse, vUv );
			gl_FragColor = opacity * texel;


		}`};class X{constructor(){this.isPass=!0,this.enabled=!0,this.needsSwap=!0,this.clear=!1,this.renderToScreen=!1}setSize(){}render(){console.error("THREE.Pass: .render() must be implemented in derived pass.")}dispose(){}}const at=new Ae(-1,1,1,-1,0,1);class rt extends De{constructor(){super(),this.setAttribute("position",new be([-1,3,0,-1,-1,0,3,-1,0],3)),this.setAttribute("uv",new be([0,2,0,0,2,0],2))}}const nt=new rt;class Se{constructor(e){this._mesh=new C(nt,e)}dispose(){this._mesh.geometry.dispose()}render(e){e.render(this._mesh,at)}get material(){return this._mesh.material}set material(e){this._mesh.material=e}}class lt extends X{constructor(e,s="tDiffuse"){super(),this.textureID=s,this.uniforms=null,this.material=null,e instanceof q?(this.uniforms=e.uniforms,this.material=e):e&&(this.uniforms=ce.clone(e.uniforms),this.material=new q({name:e.name!==void 0?e.name:"unspecified",defines:Object.assign({},e.defines),uniforms:this.uniforms,vertexShader:e.vertexShader,fragmentShader:e.fragmentShader})),this._fsQuad=new Se(this.material)}render(e,s,i){this.uniforms[this.textureID]&&(this.uniforms[this.textureID].value=i.texture),this._fsQuad.material=this.material,this.renderToScreen?(e.setRenderTarget(null),this._fsQuad.render(e)):(e.setRenderTarget(s),this.clear&&e.clear(e.autoClearColor,e.autoClearDepth,e.autoClearStencil),this._fsQuad.render(e))}dispose(){this.material.dispose(),this._fsQuad.dispose()}}class Te extends X{constructor(e,s){super(),this.scene=e,this.camera=s,this.clear=!0,this.needsSwap=!1,this.inverse=!1}render(e,s,i){const t=e.getContext(),o=e.state;o.buffers.color.setMask(!1),o.buffers.depth.setMask(!1),o.buffers.color.setLocked(!0),o.buffers.depth.setLocked(!0);let h,n;this.inverse?(h=0,n=1):(h=1,n=0),o.buffers.stencil.setTest(!0),o.buffers.stencil.setOp(t.REPLACE,t.REPLACE,t.REPLACE),o.buffers.stencil.setFunc(t.ALWAYS,h,4294967295),o.buffers.stencil.setClear(n),o.buffers.stencil.setLocked(!0),e.setRenderTarget(i),this.clear&&e.clear(),e.render(this.scene,this.camera),e.setRenderTarget(s),this.clear&&e.clear(),e.render(this.scene,this.camera),o.buffers.color.setLocked(!1),o.buffers.depth.setLocked(!1),o.buffers.color.setMask(!0),o.buffers.depth.setMask(!0),o.buffers.stencil.setLocked(!1),o.buffers.stencil.setFunc(t.EQUAL,1,4294967295),o.buffers.stencil.setOp(t.KEEP,t.KEEP,t.KEEP),o.buffers.stencil.setLocked(!0)}}class ht extends X{constructor(){super(),this.needsSwap=!1}render(e){e.state.buffers.stencil.setLocked(!1),e.state.buffers.stencil.setTest(!1)}}class ct{constructor(e,s){if(this.renderer=e,this._pixelRatio=e.getPixelRatio(),s===void 0){const i=e.getSize(new k);this._width=i.width,this._height=i.height,s=new ne(this._width*this._pixelRatio,this._height*this._pixelRatio,{type:le}),s.texture.name="EffectComposer.rt1"}else this._width=s.width,this._height=s.height;this.renderTarget1=s,this.renderTarget2=s.clone(),this.renderTarget2.texture.name="EffectComposer.rt2",this.writeBuffer=this.renderTarget1,this.readBuffer=this.renderTarget2,this.renderToScreen=!0,this.passes=[],this.copyPass=new lt(he),this.copyPass.material.blending=ke,this.clock=new Le}swapBuffers(){const e=this.readBuffer;this.readBuffer=this.writeBuffer,this.writeBuffer=e}addPass(e){this.passes.push(e),e.setSize(this._width*this._pixelRatio,this._height*this._pixelRatio)}insertPass(e,s){this.passes.splice(s,0,e),e.setSize(this._width*this._pixelRatio,this._height*this._pixelRatio)}removePass(e){const s=this.passes.indexOf(e);s!==-1&&this.passes.splice(s,1)}isLastEnabledPass(e){for(let s=e+1;s<this.passes.length;s++)if(this.passes[s].enabled)return!1;return!0}render(e){e===void 0&&(e=this.clock.getDelta());const s=this.renderer.getRenderTarget();let i=!1;for(let t=0,o=this.passes.length;t<o;t++){const h=this.passes[t];if(h.enabled!==!1){if(h.renderToScreen=this.renderToScreen&&this.isLastEnabledPass(t),h.render(this.renderer,this.writeBuffer,this.readBuffer,e,i),h.needsSwap){if(i){const n=this.renderer.getContext(),r=this.renderer.state.buffers.stencil;r.setFunc(n.NOTEQUAL,1,4294967295),this.copyPass.render(this.renderer,this.writeBuffer,this.readBuffer,e),r.setFunc(n.EQUAL,1,4294967295)}this.swapBuffers()}Te!==void 0&&(h instanceof Te?i=!0:h instanceof ht&&(i=!1))}}this.renderer.setRenderTarget(s)}reset(e){if(e===void 0){const s=this.renderer.getSize(new k);this._pixelRatio=this.renderer.getPixelRatio(),this._width=s.width,this._height=s.height,e=this.renderTarget1.clone(),e.setSize(this._width*this._pixelRatio,this._height*this._pixelRatio)}this.renderTarget1.dispose(),this.renderTarget2.dispose(),this.renderTarget1=e,this.renderTarget2=e.clone(),this.writeBuffer=this.renderTarget1,this.readBuffer=this.renderTarget2}setSize(e,s){this._width=e,this._height=s;const i=this._width*this._pixelRatio,t=this._height*this._pixelRatio;this.renderTarget1.setSize(i,t),this.renderTarget2.setSize(i,t);for(let o=0;o<this.passes.length;o++)this.passes[o].setSize(i,t)}setPixelRatio(e){this._pixelRatio=e,this.setSize(this._width,this._height)}dispose(){this.renderTarget1.dispose(),this.renderTarget2.dispose(),this.copyPass.dispose()}}class ut extends X{constructor(e,s,i=null,t=null,o=null){super(),this.scene=e,this.camera=s,this.overrideMaterial=i,this.clearColor=t,this.clearAlpha=o,this.clear=!0,this.clearDepth=!1,this.needsSwap=!1,this._oldClearColor=new P}render(e,s,i){const t=e.autoClear;e.autoClear=!1;let o,h;this.overrideMaterial!==null&&(h=this.scene.overrideMaterial,this.scene.overrideMaterial=this.overrideMaterial),this.clearColor!==null&&(e.getClearColor(this._oldClearColor),e.setClearColor(this.clearColor,e.getClearAlpha())),this.clearAlpha!==null&&(o=e.getClearAlpha(),e.setClearAlpha(this.clearAlpha)),this.clearDepth==!0&&e.clearDepth(),e.setRenderTarget(this.renderToScreen?null:i),this.clear===!0&&e.clear(e.autoClearColor,e.autoClearDepth,e.autoClearStencil),e.render(this.scene,this.camera),this.clearColor!==null&&e.setClearColor(this._oldClearColor),this.clearAlpha!==null&&e.setClearAlpha(o),this.overrideMaterial!==null&&(this.scene.overrideMaterial=h),e.autoClear=t}}const dt={uniforms:{tDiffuse:{value:null},luminosityThreshold:{value:1},smoothWidth:{value:1},defaultColor:{value:new P(0)},defaultOpacity:{value:0}},vertexShader:`

		varying vec2 vUv;

		void main() {

			vUv = uv;

			gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );

		}`,fragmentShader:`

		uniform sampler2D tDiffuse;
		uniform vec3 defaultColor;
		uniform float defaultOpacity;
		uniform float luminosityThreshold;
		uniform float smoothWidth;

		varying vec2 vUv;

		void main() {

			vec4 texel = texture2D( tDiffuse, vUv );

			float v = luminance( texel.xyz );

			vec4 outputColor = vec4( defaultColor.rgb, defaultOpacity );

			float alpha = smoothstep( luminosityThreshold, luminosityThreshold + smoothWidth, v );

			gl_FragColor = mix( outputColor, texel, alpha );

		}`};class j extends X{constructor(e,s=1,i,t){super(),this.strength=s,this.radius=i,this.threshold=t,this.resolution=e!==void 0?new k(e.x,e.y):new k(256,256),this.clearColor=new P(0,0,0),this.needsSwap=!1,this.renderTargetsHorizontal=[],this.renderTargetsVertical=[],this.nMips=5;let o=Math.round(this.resolution.x/2),h=Math.round(this.resolution.y/2);this.renderTargetBright=new ne(o,h,{type:le}),this.renderTargetBright.texture.name="UnrealBloomPass.bright",this.renderTargetBright.texture.generateMipmaps=!1;for(let m=0;m<this.nMips;m++){const d=new ne(o,h,{type:le});d.texture.name="UnrealBloomPass.h"+m,d.texture.generateMipmaps=!1,this.renderTargetsHorizontal.push(d);const v=new ne(o,h,{type:le});v.texture.name="UnrealBloomPass.v"+m,v.texture.generateMipmaps=!1,this.renderTargetsVertical.push(v),o=Math.round(o/2),h=Math.round(h/2)}const n=dt;this.highPassUniforms=ce.clone(n.uniforms),this.highPassUniforms.luminosityThreshold.value=t,this.highPassUniforms.smoothWidth.value=.01,this.materialHighPassFilter=new q({uniforms:this.highPassUniforms,vertexShader:n.vertexShader,fragmentShader:n.fragmentShader}),this.separableBlurMaterials=[];const r=[3,5,7,9,11];o=Math.round(this.resolution.x/2),h=Math.round(this.resolution.y/2);for(let m=0;m<this.nMips;m++)this.separableBlurMaterials.push(this._getSeparableBlurMaterial(r[m])),this.separableBlurMaterials[m].uniforms.invSize.value=new k(1/o,1/h),o=Math.round(o/2),h=Math.round(h/2);this.compositeMaterial=this._getCompositeMaterial(this.nMips),this.compositeMaterial.uniforms.blurTexture1.value=this.renderTargetsVertical[0].texture,this.compositeMaterial.uniforms.blurTexture2.value=this.renderTargetsVertical[1].texture,this.compositeMaterial.uniforms.blurTexture3.value=this.renderTargetsVertical[2].texture,this.compositeMaterial.uniforms.blurTexture4.value=this.renderTargetsVertical[3].texture,this.compositeMaterial.uniforms.blurTexture5.value=this.renderTargetsVertical[4].texture,this.compositeMaterial.uniforms.bloomStrength.value=s,this.compositeMaterial.uniforms.bloomRadius.value=.1;const p=[1,.8,.6,.4,.2];this.compositeMaterial.uniforms.bloomFactors.value=p,this.bloomTintColors=[new Z(1,1,1),new Z(1,1,1),new Z(1,1,1),new Z(1,1,1),new Z(1,1,1)],this.compositeMaterial.uniforms.bloomTintColors.value=this.bloomTintColors,this.copyUniforms=ce.clone(he.uniforms),this.blendMaterial=new q({uniforms:this.copyUniforms,vertexShader:he.vertexShader,fragmentShader:he.fragmentShader,blending:ze,depthTest:!1,depthWrite:!1,transparent:!0}),this._oldClearColor=new P,this._oldClearAlpha=1,this._basic=new ee,this._fsQuad=new Se(null)}dispose(){for(let e=0;e<this.renderTargetsHorizontal.length;e++)this.renderTargetsHorizontal[e].dispose();for(let e=0;e<this.renderTargetsVertical.length;e++)this.renderTargetsVertical[e].dispose();this.renderTargetBright.dispose();for(let e=0;e<this.separableBlurMaterials.length;e++)this.separableBlurMaterials[e].dispose();this.compositeMaterial.dispose(),this.blendMaterial.dispose(),this._basic.dispose(),this._fsQuad.dispose()}setSize(e,s){let i=Math.round(e/2),t=Math.round(s/2);this.renderTargetBright.setSize(i,t);for(let o=0;o<this.nMips;o++)this.renderTargetsHorizontal[o].setSize(i,t),this.renderTargetsVertical[o].setSize(i,t),this.separableBlurMaterials[o].uniforms.invSize.value=new k(1/i,1/t),i=Math.round(i/2),t=Math.round(t/2)}render(e,s,i,t,o){e.getClearColor(this._oldClearColor),this._oldClearAlpha=e.getClearAlpha();const h=e.autoClear;e.autoClear=!1,e.setClearColor(this.clearColor,0),o&&e.state.buffers.stencil.setTest(!1),this.renderToScreen&&(this._fsQuad.material=this._basic,this._basic.map=i.texture,e.setRenderTarget(null),e.clear(),this._fsQuad.render(e)),this.highPassUniforms.tDiffuse.value=i.texture,this.highPassUniforms.luminosityThreshold.value=this.threshold,this._fsQuad.material=this.materialHighPassFilter,e.setRenderTarget(this.renderTargetBright),e.clear(),this._fsQuad.render(e);let n=this.renderTargetBright;for(let r=0;r<this.nMips;r++)this._fsQuad.material=this.separableBlurMaterials[r],this.separableBlurMaterials[r].uniforms.colorTexture.value=n.texture,this.separableBlurMaterials[r].uniforms.direction.value=j.BlurDirectionX,e.setRenderTarget(this.renderTargetsHorizontal[r]),e.clear(),this._fsQuad.render(e),this.separableBlurMaterials[r].uniforms.colorTexture.value=this.renderTargetsHorizontal[r].texture,this.separableBlurMaterials[r].uniforms.direction.value=j.BlurDirectionY,e.setRenderTarget(this.renderTargetsVertical[r]),e.clear(),this._fsQuad.render(e),n=this.renderTargetsVertical[r];this._fsQuad.material=this.compositeMaterial,this.compositeMaterial.uniforms.bloomStrength.value=this.strength,this.compositeMaterial.uniforms.bloomRadius.value=this.radius,this.compositeMaterial.uniforms.bloomTintColors.value=this.bloomTintColors,e.setRenderTarget(this.renderTargetsHorizontal[0]),e.clear(),this._fsQuad.render(e),this._fsQuad.material=this.blendMaterial,this.copyUniforms.tDiffuse.value=this.renderTargetsHorizontal[0].texture,o&&e.state.buffers.stencil.setTest(!0),this.renderToScreen?(e.setRenderTarget(null),this._fsQuad.render(e)):(e.setRenderTarget(i),this._fsQuad.render(e)),e.setClearColor(this._oldClearColor,this._oldClearAlpha),e.autoClear=h}_getSeparableBlurMaterial(e){const s=[];for(let i=0;i<e;i++)s.push(.39894*Math.exp(-.5*i*i/(e*e))/e);return new q({defines:{KERNEL_RADIUS:e},uniforms:{colorTexture:{value:null},invSize:{value:new k(.5,.5)},direction:{value:new k(.5,.5)},gaussianCoefficients:{value:s}},vertexShader:`varying vec2 vUv;
				void main() {
					vUv = uv;
					gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
				}`,fragmentShader:`#include <common>
				varying vec2 vUv;
				uniform sampler2D colorTexture;
				uniform vec2 invSize;
				uniform vec2 direction;
				uniform float gaussianCoefficients[KERNEL_RADIUS];

				void main() {
					float weightSum = gaussianCoefficients[0];
					vec3 diffuseSum = texture2D( colorTexture, vUv ).rgb * weightSum;
					for( int i = 1; i < KERNEL_RADIUS; i ++ ) {
						float x = float(i);
						float w = gaussianCoefficients[i];
						vec2 uvOffset = direction * invSize * x;
						vec3 sample1 = texture2D( colorTexture, vUv + uvOffset ).rgb;
						vec3 sample2 = texture2D( colorTexture, vUv - uvOffset ).rgb;
						diffuseSum += (sample1 + sample2) * w;
						weightSum += 2.0 * w;
					}
					gl_FragColor = vec4(diffuseSum/weightSum, 1.0);
				}`})}_getCompositeMaterial(e){return new q({defines:{NUM_MIPS:e},uniforms:{blurTexture1:{value:null},blurTexture2:{value:null},blurTexture3:{value:null},blurTexture4:{value:null},blurTexture5:{value:null},bloomStrength:{value:1},bloomFactors:{value:null},bloomTintColors:{value:null},bloomRadius:{value:0}},vertexShader:`varying vec2 vUv;
				void main() {
					vUv = uv;
					gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
				}`,fragmentShader:`varying vec2 vUv;
				uniform sampler2D blurTexture1;
				uniform sampler2D blurTexture2;
				uniform sampler2D blurTexture3;
				uniform sampler2D blurTexture4;
				uniform sampler2D blurTexture5;
				uniform float bloomStrength;
				uniform float bloomRadius;
				uniform float bloomFactors[NUM_MIPS];
				uniform vec3 bloomTintColors[NUM_MIPS];

				float lerpBloomFactor(const in float factor) {
					float mirrorFactor = 1.2 - factor;
					return mix(factor, mirrorFactor, bloomRadius);
				}

				void main() {
					gl_FragColor = bloomStrength * ( lerpBloomFactor(bloomFactors[0]) * vec4(bloomTintColors[0], 1.0) * texture2D(blurTexture1, vUv) +
						lerpBloomFactor(bloomFactors[1]) * vec4(bloomTintColors[1], 1.0) * texture2D(blurTexture2, vUv) +
						lerpBloomFactor(bloomFactors[2]) * vec4(bloomTintColors[2], 1.0) * texture2D(blurTexture3, vUv) +
						lerpBloomFactor(bloomFactors[3]) * vec4(bloomTintColors[3], 1.0) * texture2D(blurTexture4, vUv) +
						lerpBloomFactor(bloomFactors[4]) * vec4(bloomTintColors[4], 1.0) * texture2D(blurTexture5, vUv) );
				}`})}}j.BlurDirectionX=new k(1,0);j.BlurDirectionY=new k(0,1);const ae={name:"OutputShader",uniforms:{tDiffuse:{value:null},toneMappingExposure:{value:1}},vertexShader:`
		precision highp float;

		uniform mat4 modelViewMatrix;
		uniform mat4 projectionMatrix;

		attribute vec3 position;
		attribute vec2 uv;

		varying vec2 vUv;

		void main() {

			vUv = uv;
			gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );

		}`,fragmentShader:`

		precision highp float;

		uniform sampler2D tDiffuse;

		#include <tonemapping_pars_fragment>
		#include <colorspace_pars_fragment>

		varying vec2 vUv;

		void main() {

			gl_FragColor = texture2D( tDiffuse, vUv );

			// tone mapping

			#ifdef LINEAR_TONE_MAPPING

				gl_FragColor.rgb = LinearToneMapping( gl_FragColor.rgb );

			#elif defined( REINHARD_TONE_MAPPING )

				gl_FragColor.rgb = ReinhardToneMapping( gl_FragColor.rgb );

			#elif defined( CINEON_TONE_MAPPING )

				gl_FragColor.rgb = CineonToneMapping( gl_FragColor.rgb );

			#elif defined( ACES_FILMIC_TONE_MAPPING )

				gl_FragColor.rgb = ACESFilmicToneMapping( gl_FragColor.rgb );

			#elif defined( AGX_TONE_MAPPING )

				gl_FragColor.rgb = AgXToneMapping( gl_FragColor.rgb );

			#elif defined( NEUTRAL_TONE_MAPPING )

				gl_FragColor.rgb = NeutralToneMapping( gl_FragColor.rgb );

			#elif defined( CUSTOM_TONE_MAPPING )

				gl_FragColor.rgb = CustomToneMapping( gl_FragColor.rgb );

			#endif

			// color space

			#ifdef SRGB_TRANSFER

				gl_FragColor = sRGBTransferOETF( gl_FragColor );

			#endif

		}`};class gt extends X{constructor(){super(),this.uniforms=ce.clone(ae.uniforms),this.material=new He({name:ae.name,uniforms:this.uniforms,vertexShader:ae.vertexShader,fragmentShader:ae.fragmentShader}),this._fsQuad=new Se(this.material),this._outputColorSpace=null,this._toneMapping=null}render(e,s,i){this.uniforms.tDiffuse.value=i.texture,this.uniforms.toneMappingExposure.value=e.toneMappingExposure,(this._outputColorSpace!==e.outputColorSpace||this._toneMapping!==e.toneMapping)&&(this._outputColorSpace=e.outputColorSpace,this._toneMapping=e.toneMapping,this.material.defines={},Ie.getTransfer(this._outputColorSpace)===Ue&&(this.material.defines.SRGB_TRANSFER=""),this._toneMapping===Ne?this.material.defines.LINEAR_TONE_MAPPING="":this._toneMapping===We?this.material.defines.REINHARD_TONE_MAPPING="":this._toneMapping===Ge?this.material.defines.CINEON_TONE_MAPPING="":this._toneMapping===Ee?this.material.defines.ACES_FILMIC_TONE_MAPPING="":this._toneMapping===Oe?this.material.defines.AGX_TONE_MAPPING="":this._toneMapping===Ye?this.material.defines.NEUTRAL_TONE_MAPPING="":this._toneMapping===Ve&&(this.material.defines.CUSTOM_TONE_MAPPING=""),this.material.needsUpdate=!0),this.renderToScreen===!0?(e.setRenderTarget(null),this._fsQuad.render(e)):(e.setRenderTarget(s),this.clear&&e.clear(e.autoClearColor,e.autoClearDepth,e.autoClearStencil),this._fsQuad.render(e))}dispose(){this.material.dispose(),this._fsQuad.dispose()}}const Y={cave_camp_v2:{version:"2.0",id:"cave_camp_v2",name:"Ruined Cave Camp",colors:{stone:"#777D87",recess:"#414354",highlight:"#A9A9AD",moss:"#64764B",wood:"#76533E",iron:"#525C70",crystal:"#41D4D1",amber:"#F3AF65",telegraph:"#EA665D",loot:"#F7D96E",water_shallow:"#356F72",water_deep:"#1E3A47",background_bright:"#7B8C98",background_dark:"#252D3B",fog_bright:"#8EA1A8",fog_dark:"#252D3B"}},autumn_courtyard_v2:{version:"2.0",id:"autumn_courtyard_v2",name:"Autumn Courtyard (Swap Demo)",colors:{stone:"#968A84",recess:"#4F404B",highlight:"#C7BDB5",moss:"#8C6F3E",wood:"#6E4434",iron:"#484556",crystal:"#E08B55",amber:"#F7B955",telegraph:"#EA4E49",loot:"#66E5D4",water_shallow:"#5E6B59",water_deep:"#313B38",background_bright:"#A89382",background_dark:"#2D232E",fog_bright:"#B8A290",fog_dark:"#2D232E"}}},se={stone_moss:{paletteRole:"stone",recessRole:"recess",highlightRole:"highlight",mossRole:"moss",baseRoughness:.88,baseMetalness:.02,worldPatchScale:.28,worldPatchStrength:.14,mossUpBias:.62,mossStrength:.58,cavityStrength:.32,edgeCatchStrength:.16,baseContactHeight:.55,baseContactStrength:.24,emissiveIntensity:0,rimStrength:0},stone_ruin:{paletteRole:"stone",recessRole:"recess",highlightRole:"highlight",mossRole:"moss",baseRoughness:.9,baseMetalness:.02,worldPatchScale:.2,worldPatchStrength:.1,mossUpBias:.78,mossStrength:.16,cavityStrength:.22,edgeCatchStrength:.1,baseContactHeight:.25,baseContactStrength:.1,emissiveIntensity:0,rimStrength:0},wood_planks:{paletteRole:"wood",recessRole:"recess",highlightRole:"highlight",mossRole:null,baseRoughness:.82,baseMetalness:.04,worldPatchScale:.45,worldPatchStrength:.1,mossUpBias:1,mossStrength:0,cavityStrength:.28,edgeCatchStrength:.14,baseContactHeight:.35,baseContactStrength:.22,emissiveIntensity:0,rimStrength:.06},iron_dark:{paletteRole:"iron",recessRole:"recess",highlightRole:"highlight",mossRole:null,baseRoughness:.48,baseMetalness:.68,worldPatchScale:.6,worldPatchStrength:.06,mossUpBias:1,mossStrength:0,cavityStrength:.24,edgeCatchStrength:.26,baseContactHeight:.25,baseContactStrength:.16,emissiveIntensity:0,rimStrength:.08},crystal_teal:{paletteRole:"crystal",recessRole:"recess",highlightRole:"highlight",mossRole:null,emissiveRole:"crystal",baseRoughness:.24,baseMetalness:.1,worldPatchScale:.5,worldPatchStrength:.08,mossUpBias:1,mossStrength:0,cavityStrength:.18,edgeCatchStrength:.34,baseContactHeight:.35,baseContactStrength:.2,emissiveIntensity:.85,rimStrength:.28},lantern_amber:{paletteRole:"amber",recessRole:"recess",highlightRole:"highlight",mossRole:null,emissiveRole:"amber",baseRoughness:.28,baseMetalness:0,worldPatchScale:.4,worldPatchStrength:0,mossUpBias:1,mossStrength:0,cavityStrength:0,edgeCatchStrength:.1,baseContactHeight:0,baseContactStrength:0,emissiveIntensity:1.65,rimStrength:.15},actor_hero:{paletteRole:"iron",recessRole:"recess",highlightRole:"highlight",mossRole:null,baseRoughness:.65,baseMetalness:.18,worldPatchScale:.4,worldPatchStrength:0,mossUpBias:1,mossStrength:0,cavityStrength:.15,edgeCatchStrength:.14,baseContactHeight:0,baseContactStrength:0,emissiveIntensity:0,rimStrength:.36},actor_enemy:{paletteRole:"recess",recessRole:"recess",highlightRole:"highlight",mossRole:null,baseRoughness:.72,baseMetalness:.12,worldPatchScale:.4,worldPatchStrength:0,mossUpBias:1,mossStrength:0,cavityStrength:.18,edgeCatchStrength:.14,baseContactHeight:0,baseContactStrength:0,emissiveIntensity:0,rimStrength:.34}},ie={pbr_baseline:{id:"pbr_baseline",label:"PBR Baseline (Control)",description:"Unmodified MeshStandardMaterial control; zero artistic shader overrides.",useStylizedShader:!1,paletteTintStrength:0,diffuseSoftness:0,diffuseMidpoint:.35,diffuseContrast:1,shadowTintBright:"#647284",shadowTintDark:"#293349",shadowTintStrength:0,warmHighlightTint:"#FFF4E4",warmHighlightStrength:0,edgeCatchMultiplier:0,mossMultiplier:0,worldPatchMultiplier:0,baseContactMultiplier:0,rimMultiplier:0,emissiveMultiplier:1,heightFogHeight:0,heightFogStrength:0,bloomStrengthDesktop:0},deaths_door:{id:"deaths_door",label:"Death's Door (Primary)",description:"Primary v2.0 candidate: smooth sculptural matte lighting, cool slate-sage shadows, warm subtle key lift, restrained moss, soft edge catches, calm perimeter mist.",useStylizedShader:!0,paletteTintStrength:.58,diffuseSoftness:.58,diffuseMidpoint:.34,diffuseContrast:1.12,shadowTintBright:"#52677D",shadowTintDark:"#26344D",shadowTintStrength:.48,warmHighlightTint:"#FAF0E0",warmHighlightStrength:.22,edgeCatchMultiplier:.9,mossMultiplier:1.05,worldPatchMultiplier:1,baseContactMultiplier:1.05,rimMultiplier:.78,emissiveMultiplier:1.18,heightFogHeight:1.45,heightFogStrength:.14,bloomStrengthDesktop:.2},hades_accent:{id:"hades_accent",label:"Hades II Accent (Secondary)",description:"Secondary comparison: bold cool-indigo/violet shadow split, crisper stylized diffuse contrast, warm amber highlights, heightened emissive and rim contrast on identical geometry.",useStylizedShader:!0,paletteTintStrength:.72,diffuseSoftness:.16,diffuseMidpoint:.4,diffuseContrast:1.42,shadowTintBright:"#3D337A",shadowTintDark:"#1E144D",shadowTintStrength:.8,warmHighlightTint:"#FFD09A",warmHighlightStrength:.36,edgeCatchMultiplier:1.65,mossMultiplier:.75,worldPatchMultiplier:1.25,baseContactMultiplier:1.35,rimMultiplier:1.45,emissiveMultiplier:1.75,heightFogHeight:1.35,heightFogStrength:.16,bloomStrengthDesktop:.38}},ft={bright:{id:"bright",label:"Bright / Soft Daylight Key",exposure:1.06,sunColor:"#FFF3DF",sunIntensity:2.35,sunPosition:[14,24,12],hemiSky:"#B8C9D9",hemiGround:"#4A525E",hemiIntensity:1.05,lanternIntensity:3.4,lanternDistance:8.5,crystalLightIntensity:2.6,crystalLightDistance:7.5,fogNear:28,fogFar:68},dark:{id:"dark",label:"Dark / Cool Cave Lighting",exposure:.96,sunColor:"#AEC4E0",sunIntensity:.92,sunPosition:[14,24,12],hemiSky:"#566A8A",hemiGround:"#1E2534",hemiIntensity:.72,lanternIntensity:7.5,lanternDistance:11.5,crystalLightIntensity:5.8,crystalLightDistance:10,fogNear:22,fogFar:56}},re={desktop:{id:"desktop",maxDpr:2,shadowMapSize:2048,lodBias:0,enableBloom:!0},mobile:{id:"mobile",maxDpr:1.25,shadowMapSize:1024,lodBias:1,enableBloom:!1}},mt=Y.cave_camp_v2;function Pe(c,e){const s=se[c],i=mt.colors[s.paletteRole],t=Y[e].colors[s.paletteRole],o=new P(i),h=new P(t);return new P(fe.clamp(h.r/Math.max(o.r,.04),.35,2.2),fe.clamp(h.g/Math.max(o.g,.04),.35,2.2),fe.clamp(h.b/Math.max(o.b,.04),.35,2.2))}class pt{entries=[];programKeys=new Set;currentProfile="deaths_door";currentLighting="bright";currentPalette="cave_camp_v2";resolveFamily(e,s="stone_moss"){const i=e.userData,t=typeof i?.material_family=="string"?i.material_family:"";if(t in se)return t;const o=e.name.toLowerCase();for(const h of Object.keys(se))if(o.includes(h))return h;return s}registerMesh(e,s="stone_moss"){const i=Array.isArray(e.material)?e.material[0]:e.material;if(!(i instanceof z))return;const t=this.resolveFamily(i,s),o=i.clone();o.name=`${i.name||t}__pbr_control`;const h=i.clone();h.name=`${i.name||t}__stylized_${t}`,h.map&&(h.map.colorSpace=$),h.emissiveMap&&(h.emissiveMap.colorSpace=$),o.map&&(o.map.colorSpace=$),o.emissiveMap&&(o.emissiveMap.colorSpace=$);const n=this.createUniformBlock(t);this.installStylizedShader(h,t,n);const r={sourcePbr:o,stylizedMat:h,familyId:t,uniforms:n,meshes:new Set([e])};this.entries.push(r),this.applyEntryState(r)}setState(e,s,i){this.currentProfile=e,this.currentLighting=s,this.currentPalette=i;for(const t of this.entries)this.applyEntryState(t)}getRegisteredProgramKeys(){return Array.from(this.programKeys).sort()}getStats(){const e=new Set(this.entries.map(s=>s.familyId));return{registeredMaterials:this.entries.length,uniqueProgramVariants:this.programKeys.size,familiesUsed:Array.from(e).sort()}}createUniformBlock(e){const s=se[e],i=Y[this.currentPalette].colors,t=ie[this.currentProfile];return{uPaletteShift:{value:Pe(e,this.currentPalette)},uPaletteTintStrength:{value:t.paletteTintStrength},uRecessColor:{value:new P(i[s.recessRole])},uHighlightColor:{value:new P(i[s.highlightRole])},uMossColor:{value:new P(s.mossRole?i[s.mossRole]:i.moss)},uShadowTint:{value:new P(t.shadowTintBright)},uShadowTintStrength:{value:t.shadowTintStrength},uWarmHighlightTint:{value:new P(t.warmHighlightTint)},uWarmHighlightStrength:{value:t.warmHighlightStrength},uDiffuseSoftness:{value:t.diffuseSoftness},uDiffuseMidpoint:{value:t.diffuseMidpoint},uDiffuseContrast:{value:t.diffuseContrast},uWorldPatchScale:{value:s.worldPatchScale},uWorldPatchStrength:{value:s.worldPatchStrength*t.worldPatchMultiplier},uMossUpBias:{value:s.mossUpBias},uMossStrength:{value:s.mossStrength*t.mossMultiplier},uEdgeCatchStrength:{value:s.edgeCatchStrength*t.edgeCatchMultiplier},uBaseContactHeight:{value:s.baseContactHeight},uBaseContactStrength:{value:s.baseContactStrength*t.baseContactMultiplier},uRimStrength:{value:s.rimStrength*t.rimMultiplier},uRimColor:{value:new P(i.highlight)},uHeightFogColor:{value:new P(i.fog_bright)},uHeightFogHeight:{value:t.heightFogHeight},uHeightFogStrength:{value:t.heightFogStrength}}}applyEntryState(e){const s=ie[this.currentProfile],i=se[e.familyId],t=Y[this.currentPalette].colors,o=this.currentLighting==="bright",h=s.useStylizedShader?e.stylizedMat:e.sourcePbr;for(const r of e.meshes)r.material!==h&&(r.material=h);if(i.emissiveIntensity>.01){const r=i.emissiveRole?t[i.emissiveRole]:t[i.paletteRole];e.sourcePbr.emissive.set(r),e.sourcePbr.emissiveIntensity=i.emissiveIntensity,e.stylizedMat.emissive.set(r),e.stylizedMat.emissiveIntensity=i.emissiveIntensity*s.emissiveMultiplier}const n=e.uniforms;n.uPaletteShift.value.copy(Pe(e.familyId,this.currentPalette)),n.uPaletteTintStrength.value=s.paletteTintStrength,n.uRecessColor.value.set(t[i.recessRole]),n.uHighlightColor.value.set(t[i.highlightRole]),n.uMossColor.value.set(i.mossRole?t[i.mossRole]:t.moss),n.uShadowTint.value.set(o?s.shadowTintBright:s.shadowTintDark),n.uShadowTintStrength.value=s.shadowTintStrength,n.uWarmHighlightTint.value.set(s.warmHighlightTint),n.uWarmHighlightStrength.value=s.warmHighlightStrength,n.uDiffuseSoftness.value=s.diffuseSoftness,n.uDiffuseMidpoint.value=s.diffuseMidpoint,n.uDiffuseContrast.value=s.diffuseContrast,n.uWorldPatchScale.value=i.worldPatchScale,n.uWorldPatchStrength.value=i.worldPatchStrength*s.worldPatchMultiplier,n.uMossUpBias.value=i.mossUpBias,n.uMossStrength.value=i.mossStrength*s.mossMultiplier,n.uEdgeCatchStrength.value=i.edgeCatchStrength*s.edgeCatchMultiplier,n.uBaseContactHeight.value=i.baseContactHeight,n.uBaseContactStrength.value=i.baseContactStrength*s.baseContactMultiplier,n.uRimStrength.value=i.rimStrength*s.rimMultiplier,e.familyId==="actor_enemy"?n.uRimColor.value.set(t.telegraph):e.familyId==="actor_hero"?n.uRimColor.value.set(o?"#FFF2D6":"#8BE8E5"):e.familyId==="crystal_teal"?n.uRimColor.value.set(t.crystal):n.uRimColor.value.set(t.highlight),n.uHeightFogColor.value.set(o?t.fog_bright:t.fog_dark),n.uHeightFogHeight.value=s.heightFogHeight,n.uHeightFogStrength.value=s.heightFogStrength}installStylizedShader(e,s,i){const t=["riftide-stylized-v2",s,e.map?"m1":"m0",e.normalMap?"n1":"n0",e.aoMap?"a1":"a0",e.emissiveMap?"e1":"e0"].join("_");this.programKeys.add(t),e.customProgramCacheKey=()=>t,e.onBeforeCompile=o=>{Object.assign(o.uniforms,i),o.vertexShader=o.vertexShader.replace("#include <common>",`
#include <common>
varying vec3 vStWorldPos;
varying vec3 vStWorldNormal;
`).replace("#include <worldpos_vertex>",`
#include <worldpos_vertex>
{
  vec4 stWp = vec4( transformed, 1.0 );
  vec3 stWn = objectNormal;
  #ifdef USE_BATCHING
    stWp = batchingMatrix * stWp;
    stWn = mat3( batchingMatrix ) * stWn;
  #endif
  #ifdef USE_INSTANCING
    stWp = instanceMatrix * stWp;
    stWn = mat3( instanceMatrix ) * stWn;
  #endif
  stWp = modelMatrix * stWp;
  vStWorldPos = stWp.xyz;
  vStWorldNormal = normalize( mat3( modelMatrix ) * stWn );
}
`),o.fragmentShader=o.fragmentShader.replace("#include <common>",`
#include <common>
varying vec3 vStWorldPos;
varying vec3 vStWorldNormal;
uniform vec3 uPaletteShift;
uniform float uPaletteTintStrength;
uniform vec3 uRecessColor;
uniform vec3 uHighlightColor;
uniform vec3 uMossColor;
uniform vec3 uShadowTint;
uniform float uShadowTintStrength;
uniform vec3 uWarmHighlightTint;
uniform float uWarmHighlightStrength;
uniform float uDiffuseSoftness;
uniform float uDiffuseMidpoint;
uniform float uDiffuseContrast;
uniform float uWorldPatchScale;
uniform float uWorldPatchStrength;
uniform float uMossUpBias;
uniform float uMossStrength;
uniform float uEdgeCatchStrength;
uniform float uBaseContactHeight;
uniform float uBaseContactStrength;
uniform float uRimStrength;
uniform vec3 uRimColor;
uniform vec3 uHeightFogColor;
uniform float uHeightFogHeight;
uniform float uHeightFogStrength;

float stLowFreqPatch( vec3 p ) {
  float a = sin( p.x * 1.13 + p.z * 0.71 ) * cos( p.z * 0.97 - p.y * 0.63 );
  float b = sin( ( p.x - p.z ) * 0.59 + p.y * 0.83 );
  return clamp( 0.5 + 0.32 * a + 0.18 * b, 0.0, 1.0 );
}
`).replace("#include <map_fragment>",`
#include <map_fragment>
{
  // Biome palette remapping without regenerating geometry or PNGs
  vec3 shifted = diffuseColor.rgb * uPaletteShift;
  diffuseColor.rgb = mix( diffuseColor.rgb, shifted, uPaletteTintStrength );

  // Calm low-frequency world-space tonal patches (camera-stable, zero micro-noise)
  float patchVal = stLowFreqPatch( vStWorldPos * uWorldPatchScale );
  if ( uWorldPatchStrength > 0.001 ) {
    vec3 patchColor = mix( uRecessColor, uHighlightColor, patchVal );
    diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * ( 0.84 + 0.32 * patchVal ) * 0.72 + patchColor * 0.28, uWorldPatchStrength );
  }

  // Upward-facing world-space moss cap refinement
  if ( uMossStrength > 0.001 ) {
    float upMask = smoothstep( uMossUpBias - 0.12, uMossUpBias + 0.14, vStWorldNormal.y - ( patchVal - 0.5 ) * 0.24 );
    diffuseColor.rgb = mix( diffuseColor.rgb, uMossColor, upMask * uMossStrength * 0.42 );
  }
}
`).replace("#include <opaque_fragment>",`
{
  // Measure REAL direct diffuse illumination (already attenuated by shadow map occlusion!)
  vec3 directDiff = reflectedLight.directDiffuse;
  float dLum = dot( directDiff, vec3( 0.2126, 0.7152, 0.0722 ) );

  // Smooth soft-wrap tonal curve (Death's Door smooth sculptural rolloff; Hades tighter contrast)
  float softHalf = max( 0.08, uDiffuseSoftness * 0.42 );
  float litRamp = smoothstep( max( 0.0, uDiffuseMidpoint - softHalf ), uDiffuseMidpoint + softHalf, dLum );
  float shapedScale = mix( 0.86, 1.08 * uDiffuseContrast, litRamp );
  vec3 stylizedDirect = directDiff * mix( 1.0, shapedScale, 0.55 );

  // Warm key highlight lift ONLY on genuinely lit surfaces (never inside shadow-map occlusion)
  stylizedDirect *= mix( vec3( 1.0 ), uWarmHighlightTint, litRamp * uWarmHighlightStrength );

  // Cool colored shadow fill ONLY on shadowed/occluded surfaces (respecting actual shadow map!)
  float shadowOcclusion = 1.0 - smoothstep( 0.015, 0.24, dLum );
  vec3 stylizedIndirect = mix(
    reflectedLight.indirectDiffuse,
    reflectedLight.indirectDiffuse * 0.76 + diffuseColor.rgb * uShadowTint * 0.68,
    shadowOcclusion * uShadowTintStrength
  );

  // Subtle view-grazing bevel edge catch & selective actor rim
  vec3 vDir = normalize( vViewPosition );
  float ndv = clamp( dot( normalize( normal ), vDir ), 0.0, 1.0 );
  float edgeCatch = smoothstep( 0.48, 0.86, 1.0 - ndv ) * ( 0.35 + 0.65 * litRamp );
  vec3 edgeContrib = uHighlightColor * ( edgeCatch * uEdgeCatchStrength * 0.22 );
  vec3 rimContrib = uRimColor * ( smoothstep( 0.46, 0.82, 1.0 - ndv ) * uRimStrength );

  outgoingLight =
    stylizedDirect +
    stylizedIndirect +
    reflectedLight.directSpecular * 0.72 +
    reflectedLight.indirectSpecular * 0.85 +
    edgeContrib +
    rimContrib +
    totalEmissiveRadiance;

  // Ground-contact architectural AO darkening (anchors rocks/walls/props softly onto floor)
  if ( uBaseContactHeight > 0.001 && uBaseContactStrength > 0.001 ) {
    float groundT = smoothstep( 0.0, uBaseContactHeight, max( 0.0, vStWorldPos.y ) );
    outgoingLight *= mix( 1.0 - uBaseContactStrength, 1.0, groundT );
  }

  // Restrained low-lying atmospheric height mist (keeps upper silhouettes crisp)
  if ( uHeightFogHeight > 0.001 && uHeightFogStrength > 0.001 ) {
    float mistT = ( 1.0 - smoothstep( 0.0, uHeightFogHeight, max( 0.0, vStWorldPos.y ) ) ) * uHeightFogStrength;
    float edgeDist = smoothstep( 6.5, 16.0, length( vStWorldPos.xz ) );
    outgoingLight = mix( outgoingLight, uHeightFogColor, mistT * ( 0.22 + 0.78 * edgeDist ) );
  }
}
#include <opaque_fragment>
`)},e.needsUpdate=!0}}const me=[{id:"rock_moss_01",fallbackFamily:"stone_moss"},{id:"rock_pillar_01",fallbackFamily:"stone_moss"},{id:"wall_ruin_01",fallbackFamily:"stone_moss"},{id:"floor_stone_01",fallbackFamily:"stone_ruin"},{id:"crystal_teal_01",fallbackFamily:"crystal_teal"},{id:"chest_iron_01",fallbackFamily:"wood_planks"},{id:"barrel_wood_01",fallbackFamily:"wood_planks"},{id:"lantern_amber_01",fallbackFamily:"iron_dark"},{id:"rock_moss_ai_01",fallbackFamily:"stone_moss"}];function vt(){const e=document.createElement("canvas");e.width=128,e.height=128;const s=e.getContext("2d"),i=s.createRadialGradient(128/2,128/2,4,128/2,128/2,128/2);i.addColorStop(0,"rgba(10, 14, 22, 0.56)"),i.addColorStop(.55,"rgba(10, 14, 22, 0.24)"),i.addColorStop(1,"rgba(10, 14, 22, 0.0)"),s.fillStyle=i,s.fillRect(0,0,128,128);const t=new qe(e);return t.colorSpace=$,t}function Re(c){let e=0;return c.traverse(s=>{if(s instanceof C&&s.geometry){const i=s.geometry.index;i?e+=i.count/3:s.geometry.attributes.position&&(e+=s.geometry.attributes.position.count/3)}}),Math.round(e)}function St(c){const e=new K,s=new C(new Fe(.9,.9,.9),new z({color:"#b55264",roughness:.8}));return s.position.y=.45,s.castShadow=!0,s.receiveShadow=!0,s.name=`${c}_placeholder`,e.add(s),e}function I(c,e,s){const i=c.clone(!0);return i.traverse(t=>{t instanceof C&&(t.castShadow=!0,t.receiveShadow=!0,e.registerMesh(t,s))}),i}function pe(c,e,s,i,t,o){const h=[];if(e.traverse(m=>{m instanceof C&&h.push(m)}),h.length!==1)return!1;const n=h[0],r=new $e(n.geometry,n.material,s.length);r.name=o,r.castShadow=!0,r.receiveShadow=!0;const p=new Ke;return s.forEach((m,d)=>{p.position.set(m.pos[0],m.pos[1],m.pos[2]),p.rotation.set(0,m.rotY,0),p.scale.set(m.scale[0],m.scale[1],m.scale[2]),p.updateMatrix(),r.setMatrixAt(d,p.matrix)}),r.instanceMatrix.needsUpdate=!0,i.registerMesh(r,t),c.add(r),!0}function ve(c,e,s){const i=new K,t=c==="hero",o=t?"actor_hero":"actor_enemy",h=new z({color:t?"#242936":"#523A4A",roughness:.72,metalness:.12}),n=new C(new je(t?.38:.42,t?1.15:1.25,8),h);n.position.y=t?.62:.66,n.castShadow=!0,n.receiveShadow=!0,e.registerMesh(n,o),i.add(n);const r=new z({color:t?"#DCD8CE":"#A99BA8",roughness:.64,metalness:.08}),p=new C(new Xe(t?.25:.27,1),r);p.position.y=t?1.38:1.44,p.castShadow=!0,e.registerMesh(p,o),i.add(p);const m=new z({color:t?"#F46A5E":"#EA665D",emissive:t?"#F45D52":"#D94D45",emissiveIntensity:t?1.5:.9,roughness:.3}),d=new C(t?new Fe(.11,.92,.06):new Be(.18,0),m);d.position.set(t?.44:.48,t?.98:1.1,t?.16:.1),d.rotation.z=t?-.32:.2,i.add(d);const v=new C(new te(1.25,1.25),s);return v.rotation.x=-Math.PI/2,v.position.y=.025,i.add(v),i}async function wt(c,e,s){const i=new Qe,t={};let o=0,h=0;for(const l of me){const g=l.id==="floor_stone_01"||l.id==="lantern_amber_01"?0:Math.min(e,l.id==="rock_moss_01"||l.id==="rock_pillar_01"||l.id==="wall_ruin_01"||l.id==="rock_moss_ai_01"?2:1),S=`./assets_v2/${l.id}/lod${g}.glb`;try{const w=await fetch(S);if(!w.ok)throw new Error(`HTTP ${w.status}`);const L=await w.arrayBuffer();o+=L.byteLength;const _e=await i.parseAsync(L,`./assets_v2/${l.id}/`);t[l.id]={id:l.id,scene:_e.scene,ok:!0,triangles:Re(_e.scene),bytes:L.byteLength}}catch(w){const L=St(l.id);t[l.id]={id:l.id,scene:L,ok:!1,error:w instanceof Error?w.message:String(w),triangles:Re(L),bytes:0}}h+=1,s?.(h,me.length,l.id)}const n=new ee({map:vt(),transparent:!0,depthWrite:!1,opacity:.9}),r=new K;r.name="cave_camp_test_room";const p=Y.cave_camp_v2.colors,m=new z({color:"#505662",roughness:.94,metalness:.02}),d=new C(new te(34,30),m);d.rotation.x=-Math.PI/2,d.position.y=-.02,d.receiveShadow=!0,c.registerMesh(d,"stone_ruin"),r.add(d);const v=[];for(let l=-2;l<=2;l++)for(let g=-2;g<=2;g++)l===2&&(g===-1||g===0)||v.push({pos:[l*3,-.155,g*3],rotY:(l*3+g*5&3)*(Math.PI/2),scale:[1,1,1]});pe(r,t.floor_stone_01.scene,v,c,"stone_ruin","inst_floor_stones");const M=[{pos:[-7.8,0,-8.2],rotY:.04},{pos:[-3.9,0,-8.3],rotY:-.02},{pos:[0,0,-8.35],rotY:0},{pos:[3.9,0,-8.25],rotY:.03},{pos:[7.8,0,-8.1],rotY:-.05},{pos:[-10.2,0,-4.4],rotY:Math.PI/2-.06,scale:[.95,.9,1]},{pos:[10.2,0,-4.6],rotY:-Math.PI/2+.05,scale:[.95,.85,1]}];for(const l of M){const g=I(t.wall_ruin_01.scene,c,"stone_moss");g.position.set(l.pos[0],l.pos[1],l.pos[2]),g.rotation.y=l.rotY,l.scale&&g.scale.set(l.scale[0],l.scale[1],l.scale[2]),r.add(g)}const H=[{pos:[-9.8,0,-7.8],rotY:.4,scale:[1.15,1.15,1.15]},{pos:[9.8,0,-7.6],rotY:2.1,scale:[1.2,1.25,1.15]},{pos:[-10.4,0,1.6],rotY:1.2,scale:[1.05,1,1.05]},{pos:[10.5,0,2.2],rotY:3.4,scale:[1.1,1.05,1.05]},{pos:[-9.2,0,7.6],rotY:5,scale:[.95,.82,.95]},{pos:[9.4,0,7.4],rotY:.8,scale:[.95,.85,.95]}];pe(r,t.rock_pillar_01.scene,H,c,"stone_moss","inst_rock_pillars");const y=[{pos:[-8.2,0,-6.2],rotY:.5,scale:[1.15,1.05,1.1]},{pos:[-8.8,0,-1.6],rotY:2.2,scale:[1,.9,1]},{pos:[-8.4,0,4.4],rotY:4.1,scale:[1.2,1.1,1.15]},{pos:[-5.4,0,7.2],rotY:1.4,scale:[.95,.85,.95]},{pos:[5.2,0,7.4],rotY:3.1,scale:[1.1,.95,1.05]},{pos:[8.4,0,4.8],rotY:.9,scale:[1.25,1.1,1.1]},{pos:[8.2,0,-5.8],rotY:2.7,scale:[1.05,1,1]},{pos:[3.2,0,-6.8],rotY:5.2,scale:[.85,.8,.85]},{pos:[-3.8,0,-6.9],rotY:1.8,scale:[.9,.82,.9]}];if(pe(r,t.rock_moss_01.scene,y,c,"stone_moss","inst_rock_moss"),t.rock_moss_ai_01?.ok){const l=I(t.rock_moss_ai_01.scene,c,"stone_moss");l.position.set(-6.8,0,6.2),l.rotation.y=.65,r.add(l)}const T=I(t.chest_iron_01.scene,c,"wood_planks");T.position.set(-6.8,0,-3.4),T.rotation.y=.52,r.add(T);const U=new C(new te(1.75,1.3),n);U.rotation.x=-Math.PI/2,U.position.set(-6.8,.03,-3.4),r.add(U);const we=[[-7.9,0,-2.2,.3],[-7.2,0,-1.6,1.5],[-8.1,0,-3.5,2.4],[5.8,0,-6.2,.8]];for(const[l,g,S,w]of we){const L=I(t.barrel_wood_01.scene,c,"wood_planks");L.position.set(l,g,S),L.rotation.y=w,r.add(L)}const J=[[-5.8,0,-3.9],[-6.2,0,-1.3]];for(const[l,g,S]of J){const w=I(t.lantern_amber_01.scene,c,"iron_dark");w.position.set(l,g,S),w.rotation.y=.4,r.add(w)}const W=new Me(p.amber,3.4,8.5,1.6);W.position.set(-6,1.35,-2.9),W.castShadow=!1,r.add(W);const _=new z({color:p.water_shallow,emissive:p.water_deep,emissiveIntensity:.25,roughness:.24,metalness:.14,transparent:!0,opacity:.9}),V=new C(new ye(2.78,28),_);V.rotation.x=-Math.PI/2,V.position.set(7.25,-.012,-1.5),V.receiveShadow=!0,r.add(V);const D=[{pos:[7.6,-.01,-2.5],rotY:.3,scale:1.25},{pos:[8.4,-.01,-.8],rotY:2,scale:1.05},{pos:[5.9,-.01,-2.9],rotY:4.1,scale:.88},{pos:[7.1,-.01,.45],rotY:1.2,scale:.78}];for(const l of D){const g=I(t.crystal_teal_01.scene,c,"crystal_teal");g.position.set(l.pos[0],l.pos[1],l.pos[2]),g.rotation.y=l.rotY,g.scale.setScalar(l.scale),r.add(g)}const b=new Me(p.crystal,2.6,7.5,1.6);b.position.set(6.8,1.6,-1.8),b.castShadow=!1,r.add(b);const G=ve("hero",c,n);G.position.set(-1.4,.025,1.2),G.rotation.y=.65,r.add(G);const E=[[1.9,.025,-1.4],[3.1,.025,1.6],[-.6,.025,-3.6]];for(const[l,g,S]of E){const w=ve("enemy",c,n);w.position.set(l,g,S),w.rotation.y=Math.atan2(-1.4-l,1.2-S),r.add(w)}const N=new K;N.name="stress_20_actors",N.visible=!1;const a=[[-2.8,2.2,"hero"],[-2,2.9,"hero"],[-.3,2.4,"hero"],[1.2,-3.2,"enemy"],[2.5,-2.8,"enemy"],[3.8,-1.9,"enemy"],[4.2,.2,"enemy"],[3.8,3.1,"enemy"],[2.2,3.6,"enemy"],[.6,4.1,"enemy"],[-1.4,4.2,"enemy"],[-3.6,3.4,"enemy"],[-4.6,.8,"enemy"],[-4.1,-1.4,"enemy"],[-2.8,-4.2,"enemy"],[.5,-4.6,"enemy"]];for(const[l,g,S]of a){const w=ve(S,c,n);w.position.set(l,.025,g),w.rotation.y=Math.atan2(-l,-g),N.add(w)}r.add(N);const u=new ee({color:p.telegraph,transparent:!0,opacity:.72,side:Ce,depthWrite:!1}),f=new C(new xe(1.42,1.62,48),u);f.rotation.x=-Math.PI/2,f.position.set(1.9,.045,-1.4),r.add(f);const R=new C(new ye(1.42,48),new ee({color:p.telegraph,transparent:!0,opacity:.17,depthWrite:!1}));R.rotation.x=-Math.PI/2,R.position.set(1.9,.042,-1.4),r.add(R);const B=new z({color:p.loot,emissive:p.loot,emissiveIntensity:1.2,roughness:.25,metalness:.2}),F=new C(new Be(.24,0),B);F.position.set(-4.7,.52,-2.5),r.add(F);const O=new C(new xe(.38,.48,32),new ee({color:p.loot,transparent:!0,opacity:.85,side:Ce,depthWrite:!1}));O.rotation.x=-Math.PI/2,O.position.set(-4.7,.045,-2.5),r.add(O);const x=new K;x.name="neutral_asset_studio",x.visible=!1;const A=new C(new te(36,20),new z({color:"#787B80",roughness:.92,metalness:0}));A.rotation.x=-Math.PI/2,A.receiveShadow=!0,x.add(A);const ue=[{id:"rock_moss_01",x:-7.5,z:-2.2,rotY:.45},{id:"rock_moss_ai_01",x:-3.5,z:-2.2,rotY:.45},{id:"rock_pillar_01",x:.5,z:-2.5,rotY:.35,scale:.72},{id:"wall_ruin_01",x:5.5,z:-2.6,rotY:.2,scale:.85},{id:"floor_stone_01",x:-7,z:2.6,rotY:.15,scale:.85},{id:"crystal_teal_01",x:-2.5,z:2.4,rotY:.4},{id:"chest_iron_01",x:1.5,z:2.4,rotY:.45,scale:1.35},{id:"barrel_wood_01",x:4.8,z:2.4,rotY:.4,scale:1.5},{id:"lantern_amber_01",x:7.4,z:2.4,rotY:.5,scale:2.2}];for(const l of ue){const g=t[l.id];if(!g)continue;const S=I(g.scene,c,me.find(w=>w.id===l.id).fallbackFamily);S.position.set(l.x,0,l.z),S.rotation.y=l.rotY,l.scale&&S.scale.setScalar(l.scale),x.add(S)}const Q=new K;Q.name="ai_vs_procedural_boulder",Q.visible=!1;const oe=new C(new te(14,10),new z({color:"#646A73",roughness:.9,metalness:0}));oe.rotation.x=-Math.PI/2,oe.receiveShadow=!0,c.registerMesh(oe,"stone_ruin"),Q.add(oe);const de=I(t.rock_moss_01.scene,c,"stone_moss");de.position.set(-1.35,0,0),de.rotation.y=.4,Q.add(de);const ge=I(t.rock_moss_ai_01.scene,c,"stone_moss");return ge.position.set(1.35,0,0),ge.rotation.y=.4,Q.add(ge),{roomGroup:r,studioGroup:x,aiCompareGroup:Q,waterMaterial:_,telegraphMaterial:u,lootMaterial:B,groundMaterial:m,lanternLight:W,crystalLight:b,stressActorsGroup:N,loadedAssets:t,totalPayloadBytes:o,applyPalette:(l,g)=>{const S=Y[l].colors;_.color.set(S.water_shallow),_.emissive.set(S.water_deep),_.emissiveIntensity=g==="dark"?.42:.2,u.color.set(S.telegraph),B.color.set(S.loot),B.emissive.set(S.loot),W.color.set(S.amber),b.color.set(S.crystal)},setStressActors:l=>{N.visible=l}}}async function _t(){const c=new URLSearchParams(window.location.search);let e=c.get("profile")||"deaths_door";e in ie||(e="deaths_door");let s=c.get("lighting")==="dark"?"dark":"bright",i=c.get("tier")==="mobile"?"mobile":"desktop",t=c.get("palette")==="autumn_courtyard_v2"?"autumn_courtyard_v2":"cave_camp_v2",o=["room","gameplay","studio","ai_compare"].includes(c.get("view")||"")?c.get("view"):"room",h=c.get("stress")==="1",n=c.get("hud")!=="0";const r=document.getElementById("loading-status"),p=document.getElementById("control-panel"),m=document.getElementById("metrics-readout"),d=new Je({antialias:!0,powerPreference:"high-performance",preserveDrawingBuffer:!0});d.outputColorSpace=$,d.toneMapping=Ee,d.shadowMap.enabled=!0,d.shadowMap.type=Ze,d.info.autoReset=!1,document.body.prepend(d.domElement);const v=new et,M=new tt(30,window.innerWidth/Math.max(1,window.innerHeight),.5,180),H=new st("#B8C9D9","#4A525E",1.05);v.add(H);const y=new it("#FFF3DF",2.35);y.castShadow=!0,y.shadow.bias=-5e-4,y.shadow.normalBias=.03,Object.assign(y.shadow.camera,{left:-17,right:17,top:17,bottom:-17,near:4,far:65}),v.add(y),v.add(y.target);let T=null,U=null;(()=>{const a=re[i],u=Math.min(window.devicePixelRatio||1,a.maxDpr);d.setPixelRatio(u),d.setSize(window.innerWidth,window.innerHeight),T?.dispose(),T=new ct(d),T.setPixelRatio(u),T.setSize(window.innerWidth,window.innerHeight),T.addPass(new ut(v,M)),U=new j(new k(window.innerWidth,window.innerHeight),.22,.45,.86),T.addPass(U),T.addPass(new gt)})();const J=new pt,W=re[i].lodBias,_=await wt(J,W,(a,u,f)=>{r.textContent=`Loading validated GLBs (${a}/${u}): ${f}`});v.add(_.roomGroup),v.add(_.studioGroup),v.add(_.aiCompareGroup),r.style.display="none";const V=()=>{M.aspect=window.innerWidth/Math.max(1,window.innerHeight),o==="room"?(M.fov=31,M.position.set(16.5,25.5,22),M.lookAt(0,.4,-.8)):o==="gameplay"?(M.fov=30,M.position.set(-1.4,24.5,20.5),M.lookAt(-.4,.5,.2)):o==="studio"?(M.fov=26,M.position.set(0,16.5,26.5),M.lookAt(0,.8,.2)):(M.fov=28,M.position.set(0,4.4,6.8),M.lookAt(0,.55,0)),M.updateProjectionMatrix()},D=()=>{const a=ie[e],u=ft[s],f=re[i],R=Y[t],B=s==="bright";_.roomGroup.visible=o==="room"||o==="gameplay",_.studioGroup.visible=o==="studio",_.aiCompareGroup.visible=o==="ai_compare",_.setStressActors(h);const F=Math.min(window.devicePixelRatio||1,f.maxDpr);if(d.setPixelRatio(F),d.setSize(window.innerWidth,window.innerHeight),T?.setPixelRatio(F),T?.setSize(window.innerWidth,window.innerHeight),y.shadow.mapSize.width!==f.shadowMapSize&&(y.shadow.mapSize.set(f.shadowMapSize,f.shadowMapSize),y.shadow.map?.dispose(),y.shadow.map=null),o==="studio")d.toneMappingExposure=1.02,v.background=new P("#6E7278"),v.fog=null,y.color.set("#FFFFFF"),y.intensity=1.85,y.position.set(10,18,14),H.color.set("#EAECEF"),H.groundColor.set("#7A7E85"),H.intensity=1.15;else{d.toneMappingExposure=u.exposure;const O=B?R.colors.background_bright:R.colors.background_dark,x=B?R.colors.fog_bright:R.colors.fog_dark;v.background=new P(O),v.fog=new ot(x,u.fogNear,u.fogFar),y.color.set(u.sunColor),y.intensity=u.sunIntensity,y.position.set(u.sunPosition[0],u.sunPosition[1],u.sunPosition[2]),H.color.set(u.hemiSky),H.groundColor.set(u.hemiGround),H.intensity=u.hemiIntensity,_.lanternLight.intensity=u.lanternIntensity,_.lanternLight.distance=u.lanternDistance,_.crystalLight.intensity=u.crystalLightIntensity,_.crystalLight.distance=u.crystalLightDistance}_.applyPalette(t,s),J.setState(o==="studio"?"pbr_baseline":e,s,t),U&&(U.strength=f.enableBloom?a.bloomStrengthDesktop:0),V(),p.style.display=n?"block":"none",N()},b=()=>{const a=ie[e],f=re[i].enableBloom&&a.bloomStrengthDesktop>.01&&o!=="studio"&&T!==null;d.info.reset(),f&&T?T.render():d.render(v,M)},G=()=>{const a=d.info,u=J.getStats(),f=performance.memory,R={};for(const[B,F]of Object.entries(_.loadedAssets))R[B]={ok:F.ok,triangles:F.triangles,bytes:F.bytes,error:F.error};return{profile:e,lighting:s,tier:i,palette:t,view:o,stressActors:h,viewport:[window.innerWidth,window.innerHeight],dpr:d.getPixelRatio(),drawCalls:a.render.calls,triangles:a.render.triangles,geometries:a.memory.geometries,textures:a.memory.textures,shaderPrograms:a.programs?a.programs.length:0,uniqueStylizedProgramVariants:u.uniqueProgramVariants,familiesUsed:u.familiesUsed,totalPayloadBytes:_.totalPayloadBytes,jsHeapMb:f?.usedJSHeapSize?Math.round(f.usedJSHeapSize/1048576*10)/10:null,loadedAssetStatus:R}},E=()=>{const a=G();m.textContent=`Profile: ${a.profile} | Light: ${a.lighting} | Tier: ${a.tier} | Palette: ${a.palette}
Draw calls: ${a.drawCalls} | Visible tris: ${a.triangles.toLocaleString()} | Programs: ${a.shaderPrograms}
Shared variants: ${a.uniqueStylizedProgramVariants} | GLB payload: ${(a.totalPayloadBytes/1024).toFixed(0)} KB`},N=()=>{document.querySelectorAll("[data-profile]").forEach(u=>{u.classList.toggle("active",u.dataset.profile===e)}),document.querySelectorAll("[data-lighting]").forEach(u=>{u.classList.toggle("active",u.dataset.lighting===s)}),document.querySelectorAll("[data-tier]").forEach(u=>{u.classList.toggle("active",u.dataset.tier===i)}),document.querySelectorAll("[data-palette]").forEach(u=>{u.classList.toggle("active",u.dataset.palette===t)}),document.querySelectorAll("[data-view]").forEach(u=>{u.classList.toggle("active",u.dataset.view===o)});const a=document.getElementById("btn-stress");a&&a.classList.toggle("active",h)};document.querySelectorAll("[data-profile]").forEach(a=>a.addEventListener("click",()=>{e=a.dataset.profile,D(),b(),E()})),document.querySelectorAll("[data-lighting]").forEach(a=>a.addEventListener("click",()=>{s=a.dataset.lighting,D(),b(),E()})),document.querySelectorAll("[data-tier]").forEach(a=>a.addEventListener("click",()=>{i=a.dataset.tier,D(),b(),E()})),document.querySelectorAll("[data-palette]").forEach(a=>a.addEventListener("click",()=>{t=a.dataset.palette,D(),b(),E()})),document.querySelectorAll("[data-view]").forEach(a=>a.addEventListener("click",()=>{o=a.dataset.view,D(),b(),E()})),document.getElementById("btn-stress")?.addEventListener("click",()=>{h=!h,D(),b(),E()}),window.addEventListener("resize",()=>{D(),b(),E()}),D(),b(),b(),E(),window.__styleLab={ready:!0,setConfig(a){a.profile&&(e=a.profile),a.lighting&&(s=a.lighting),a.tier&&(i=a.tier),a.palette&&(t=a.palette),a.view&&(o=a.view),typeof a.stressActors=="boolean"&&(h=a.stressActors),typeof a.hudVisible=="boolean"&&(n=a.hudVisible),D(),b(),b(),E()},renderFrames(a){for(let u=0;u<a;u++)b();E()},async measurePerformance(a,u){for(let x=0;x<a;x++)await new Promise(A=>requestAnimationFrame(()=>A())),b();const f=[];let R=performance.now();for(let x=0;x<u;x++){await new Promise(ue=>requestAnimationFrame(()=>ue())),b();const A=performance.now();f.push(A-R),R=A}f.sort((x,A)=>x-A);const B=f[Math.floor(f.length*.5)]||0,F=f[Math.floor(f.length*.95)]||0,O=f.reduce((x,A)=>x+A,0)/Math.max(1,f.length);return E(),{warmupFrames:a,sampleFrames:u,medianMs:Math.round(B*100)/100,p95Ms:Math.round(F*100)/100,avgMs:Math.round(O*100)/100,minMs:Math.round((f[0]||0)*100)/100,maxMs:Math.round((f[f.length-1]||0)*100)/100,fpsFromMedian:B>0?Math.round(1e3/B*10)/10:0,telemetry:G()}},getTelemetry:G}}_t().catch(c=>{const e=document.getElementById("loading-status");e&&(e.textContent=`Style Lab init error: ${String(c)}`),console.error(c)});
//# sourceMappingURL=styleLab-CMun2FGT.js.map
