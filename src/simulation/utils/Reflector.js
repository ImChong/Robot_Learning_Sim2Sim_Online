import {
	Matrix4,
	Mesh,
	PerspectiveCamera,
	Plane,
	Vector2,
	Vector3,
	Vector4,
	WebGLRenderTarget,
	HalfFloatType,
	NoToneMapping,
	LinearEncoding,
	MeshPhysicalMaterial
} from 'three';

class Reflector extends Mesh {

	constructor( geometry, options = {} ) {

		super( geometry );

		this.isReflector = true;

		this.type = 'Reflector';
		this.camera = new PerspectiveCamera();

		const scope = this;

		const textureWidth = options.textureWidth || 512;
		const textureHeight = options.textureHeight || 512;
		const clipBias = options.clipBias || 0;
		const multisample = ( options.multisample !== undefined ) ? options.multisample : 4;
		const blendTexture = options.texture || undefined;
		const reflectivity = ( options.reflectivity !== undefined ) ? options.reflectivity : 0.13;
		const fadeNear = ( options.fadeNear !== undefined ) ? options.fadeNear : 1.0;
		const fadeFar = ( options.fadeFar !== undefined ) ? options.fadeFar : 12.0;
		const roughness = ( options.roughness !== undefined ) ? options.roughness : 0.78;
		const metalness = ( options.metalness !== undefined ) ? options.metalness : 0.0;
		const envMapIntensity = ( options.envMapIntensity !== undefined ) ? options.envMapIntensity : 0.08;
		const fogEnabled = options.fog !== undefined ? Boolean( options.fog ) : true;

		//

		const reflectorPlane = new Plane();
		const normal = new Vector3();
		const reflectorWorldPosition = new Vector3();
		const cameraWorldPosition = new Vector3();
		const rotationMatrix = new Matrix4();
		const lookAtPosition = new Vector3( 0, 0, - 1 );
		const clipPlane = new Vector4();

		const view = new Vector3();
		const target = new Vector3();
		const q = new Vector4();

		const textureMatrix = new Matrix4();
		const virtualCamera = this.camera;

		this._textureSize = textureWidth;
		this._multisample = multisample;
		this._renderTarget = new WebGLRenderTarget( textureWidth, textureHeight, { samples: multisample, type: HalfFloatType } );

		const sharedUniforms = {
			tDiffuse: { value: this._renderTarget.texture },
			textureMatrix: { value: textureMatrix },
			uReflectivity: { value: reflectivity },
			uFadeNear: { value: fadeNear },
			uFadeFar: { value: fadeFar },
			uAnchorXZ: { value: new Vector2( 0, 0 ) }
		};
		this._uniforms = sharedUniforms;

		this.material = new MeshPhysicalMaterial( {
			map: blendTexture,
			roughness,
			metalness,
			envMapIntensity,
			fog: fogEnabled
		} );
		this.material.uniforms = sharedUniforms;
		this.material.customProgramCacheKey = () => 'sim2sim-reflector-v1';
		this.material.onBeforeCompile = ( shader ) => {

			let bodyStart = shader.vertexShader.indexOf( 'void main() {' );
			shader.vertexShader =
				shader.vertexShader.slice( 0, bodyStart ) +
				'\nuniform mat4 textureMatrix;\nvarying vec4 vUv3;\nvarying vec3 vFloorWorldPos;\n' +
				shader.vertexShader.slice( bodyStart ).replace(
					/}\s*$/,
					'\n\tvUv3 = textureMatrix * vec4( position, 1.0 );\n\tvFloorWorldPos = ( modelMatrix * vec4( position, 1.0 ) ).xyz;\n}'
				);

			bodyStart = shader.fragmentShader.indexOf( 'void main() {' );
			const prefix =
				'\nuniform sampler2D tDiffuse;\nuniform float uReflectivity;\nuniform float uFadeNear;\nuniform float uFadeFar;\nuniform vec2 uAnchorXZ;\nvarying vec4 vUv3;\nvarying vec3 vFloorWorldPos;\n';
			const mainBody = shader.fragmentShader.slice( bodyStart ).replace(
				'#include <tonemapping_fragment>',
				`vec4 reflSample = texture2DProj( tDiffuse, vUv3 );
				float distXZ = length( vFloorWorldPos.xz - uAnchorXZ );
				float reflFade = smoothstep( uFadeFar, uFadeNear, distXZ );
				float reflMask = clamp( uReflectivity * reflFade, 0.0, 0.5 );
				gl_FragColor.rgb = mix( gl_FragColor.rgb, reflSample.rgb, reflMask );
				#include <tonemapping_fragment>`
			);
			shader.fragmentShader = shader.fragmentShader.slice( 0, bodyStart ) + prefix + mainBody;

			shader.uniforms.tDiffuse = sharedUniforms.tDiffuse;
			shader.uniforms.textureMatrix = sharedUniforms.textureMatrix;
			shader.uniforms.uReflectivity = sharedUniforms.uReflectivity;
			shader.uniforms.uFadeNear = sharedUniforms.uFadeNear;
			shader.uniforms.uFadeFar = sharedUniforms.uFadeFar;
			shader.uniforms.uAnchorXZ = sharedUniforms.uAnchorXZ;
			this.material.uniforms = shader.uniforms;
			this.material.userData.shader = shader;
		};
		this.receiveShadow = true;


		this.onBeforeRender = function ( renderer, scene, camera ) {

			reflectorWorldPosition.setFromMatrixPosition( scope.matrixWorld );
			cameraWorldPosition.setFromMatrixPosition( camera.matrixWorld );

			rotationMatrix.extractRotation( scope.matrixWorld );

			normal.set( 0, 0, 1 );
			normal.applyMatrix4( rotationMatrix );

			view.subVectors( reflectorWorldPosition, cameraWorldPosition );

			// Avoid rendering when reflector is facing away

			if ( view.dot( normal ) > 0 ) return;

			view.reflect( normal ).negate();
			view.add( reflectorWorldPosition );

			rotationMatrix.extractRotation( camera.matrixWorld );

			lookAtPosition.set( 0, 0, - 1 );
			lookAtPosition.applyMatrix4( rotationMatrix );
			lookAtPosition.add( cameraWorldPosition );

			target.subVectors( reflectorWorldPosition, lookAtPosition );
			target.reflect( normal ).negate();
			target.add( reflectorWorldPosition );

			virtualCamera.position.copy( view );
			virtualCamera.up.set( 0, 1, 0 );
			virtualCamera.up.applyMatrix4( rotationMatrix );
			virtualCamera.up.reflect( normal );
			virtualCamera.lookAt( target );

			virtualCamera.far = camera.far; // Used in WebGLBackground

			virtualCamera.updateMatrixWorld();
			virtualCamera.projectionMatrix.copy( camera.projectionMatrix );

			// Update the texture matrix
			textureMatrix.set(
				0.5, 0.0, 0.0, 0.5,
				0.0, 0.5, 0.0, 0.5,
				0.0, 0.0, 0.5, 0.5,
				0.0, 0.0, 0.0, 1.0
			);
			textureMatrix.multiply( virtualCamera.projectionMatrix );
			textureMatrix.multiply( virtualCamera.matrixWorldInverse );
			textureMatrix.multiply( scope.matrixWorld );

			// Now update projection matrix with new clip plane, implementing code from: http://www.terathon.com/code/oblique.html
			// Paper explaining this technique: http://www.terathon.com/lengyel/Lengyel-Oblique.pdf
			reflectorPlane.setFromNormalAndCoplanarPoint( normal, reflectorWorldPosition );
			reflectorPlane.applyMatrix4( virtualCamera.matrixWorldInverse );

			clipPlane.set( reflectorPlane.normal.x, reflectorPlane.normal.y, reflectorPlane.normal.z, reflectorPlane.constant );

			const projectionMatrix = virtualCamera.projectionMatrix;

			q.x = ( Math.sign( clipPlane.x ) + projectionMatrix.elements[ 8 ] ) / projectionMatrix.elements[ 0 ];
			q.y = ( Math.sign( clipPlane.y ) + projectionMatrix.elements[ 9 ] ) / projectionMatrix.elements[ 5 ];
			q.z = - 1.0;
			q.w = ( 1.0 + projectionMatrix.elements[ 10 ] ) / projectionMatrix.elements[ 14 ];

			// Calculate the scaled plane vector
			clipPlane.multiplyScalar( 2.0 / clipPlane.dot( q ) );

			// Replacing the third row of the projection matrix
			projectionMatrix.elements[ 2 ] = clipPlane.x;
			projectionMatrix.elements[ 6 ] = clipPlane.y;
			projectionMatrix.elements[ 10 ] = clipPlane.z + 1.0 - clipBias;
			projectionMatrix.elements[ 14 ] = clipPlane.w;

			// Render
			scope.visible = false;

			const currentRenderTarget = renderer.getRenderTarget();

			const currentXrEnabled = renderer.xr.enabled;
			const currentShadowAutoUpdate = renderer.shadowMap.autoUpdate;
			const currentOutputEncoding = renderer.outputEncoding;
			const currentToneMapping = renderer.toneMapping;

			renderer.xr.enabled = false; // Avoid camera modification
			renderer.shadowMap.autoUpdate = false; // Avoid re-computing shadows
			renderer.outputEncoding = LinearEncoding;
			renderer.toneMapping = NoToneMapping;

			renderer.setRenderTarget( scope._renderTarget );

			renderer.state.buffers.depth.setMask( true ); // make sure the depth buffer is writable so it can be properly cleared, see #18897

			if ( renderer.autoClear === false ) renderer.clear();
			renderer.render( scene, virtualCamera );

			renderer.xr.enabled = currentXrEnabled;
			renderer.shadowMap.autoUpdate = currentShadowAutoUpdate;
			renderer.outputEncoding = currentOutputEncoding;
			renderer.toneMapping = currentToneMapping;

			renderer.setRenderTarget( currentRenderTarget );

			// Restore viewport

			const viewport = camera.viewport;

			if ( viewport !== undefined ) {

				renderer.state.viewport( viewport );

			}

			scope.visible = true;

		};

		this.getRenderTarget = function () {

			return scope._renderTarget;

		};

		this.setReflectivity = function ( value ) {

			sharedUniforms.uReflectivity.value = Number.isFinite( value ) ? value : 0.13;

		};

		this.setFadeRange = function ( nearDist, farDist ) {

			if ( Number.isFinite( nearDist ) ) {
				sharedUniforms.uFadeNear.value = nearDist;
			}
			if ( Number.isFinite( farDist ) ) {
				sharedUniforms.uFadeFar.value = farDist;
			}

		};

		this.setAnchorXZ = function ( x, z ) {

			sharedUniforms.uAnchorXZ.value.set(
				Number.isFinite( x ) ? x : 0,
				Number.isFinite( z ) ? z : 0
			);

		};

		this.setFloorAppearance = function ( {
			texture,
			roughness: nextRoughness,
			metalness: nextMetalness,
			reflectivity: nextReflectivity,
			envMapIntensity: nextEnvMapIntensity,
			fog: nextFog,
			fadeNear: nextFadeNear,
			fadeFar: nextFadeFar
		} = {} ) {

			if ( texture !== undefined ) {
				scope.material.map = texture;
			}
			if ( Number.isFinite( nextRoughness ) ) {
				scope.material.roughness = nextRoughness;
			}
			if ( Number.isFinite( nextMetalness ) ) {
				scope.material.metalness = nextMetalness;
			}
			if ( Number.isFinite( nextEnvMapIntensity ) ) {
				scope.material.envMapIntensity = nextEnvMapIntensity;
			}
			if ( typeof nextFog === 'boolean' ) {
				scope.material.fog = nextFog;
			}
			if ( Number.isFinite( nextReflectivity ) ) {
				scope.setReflectivity( nextReflectivity );
			}
			scope.setFadeRange( nextFadeNear, nextFadeFar );
			scope.material.color.setRGB( 1, 1, 1 );
			scope.material.needsUpdate = true;

		};

		this.setReflectionQuality = function ( textureSize, multisample ) {

			const size = Math.max( 64, Math.min( 1024, Math.round( textureSize ) ) );
			const samples = multisample !== undefined ? multisample : scope._multisample;
			if ( size === scope._textureSize && samples === scope._multisample ) {
				return;
			}

			scope._renderTarget.dispose();
			scope._textureSize = size;
			scope._multisample = samples;
			scope._renderTarget = new WebGLRenderTarget( size, size, { samples: samples, type: HalfFloatType } );

			sharedUniforms.tDiffuse.value = scope._renderTarget.texture;
			const compiled = scope.material.userData.shader;
			if ( compiled?.uniforms?.tDiffuse ) {
				compiled.uniforms.tDiffuse.value = scope._renderTarget.texture;
			}

		};

		this.dispose = function () {

			scope._renderTarget.dispose();
			scope.material.dispose();

		};

	}

}

export { Reflector };
