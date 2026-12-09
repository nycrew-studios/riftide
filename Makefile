.PHONY: native net-build net-test wasm poses map gdd sfx web-build web-test test-plan test-changed web-dev verify

EMSDK_ENV := $(HOME)/.local/emsdk/emsdk_env.sh

native:
	cmake -S combat_core -B build/native -G Ninja -DCMAKE_BUILD_TYPE=Release -DCOMBAT_TESTS=OFF
	cmake --build build/native --target combat_replay

net-build:
	cmake -S netcode -B build/net -G Ninja -DCMAKE_BUILD_TYPE=Release -DCOMBAT_NET_TESTS=ON
	cmake --build build/net --target combat_server combat_net_tests

net-test: net-build
	ctest --test-dir build/net --output-on-failure -j$$(nproc)

wasm:
	bash -c 'source "$(EMSDK_ENV)" && emcmake cmake -S wasm -B wasm/build -G Ninja -DCMAKE_BUILD_TYPE=Release && cmake --build wasm/build'
	mkdir -p web/public/wasm
	cp wasm/build/combat_core.js wasm/build/combat_core.wasm web/public/wasm/

poses:
	cd web && npx tsx tools/pack_poses.ts

map:
	cd web && npx tsx tools/compile_map.ts && npx tsx tools/check_map.ts

gdd:
	cd web && npx tsx tools/build_gdd.ts

sfx:
	python3 web/tools/generate_sfx.py

web-build: poses map gdd
	cd web && npm run build

web-test: native wasm poses map sfx
	node wasm/verify_determinism.mjs
	cd web && npm run build && npm run test:unit && npm run test:visual

test-plan:
	cd web && npx tsx tools/test_impact.ts --plan

test-changed:
	cd web && npx tsx tools/test_impact.ts --run

web-dev: poses map
	cd web && npm run dev

deploy-pages: wasm poses map sfx web-build
	rm -rf /tmp/riftide-gh-pages && mkdir -p /tmp/riftide-gh-pages
	cp -r web/dist/. /tmp/riftide-gh-pages/
	touch /tmp/riftide-gh-pages/.nojekyll
	git -C /tmp/riftide-gh-pages init -b gh-pages
	git -C /tmp/riftide-gh-pages add -A
	git -C /tmp/riftide-gh-pages commit -m "deploy: update Riftide GitHub Pages build"
	git -C /tmp/riftide-gh-pages remote add origin https://github.com/nycrew-studios/riftide.git
	git -C /tmp/riftide-gh-pages push -f origin gh-pages
	rm -rf /tmp/riftide-gh-pages
