/*
 * Copyright (c) 2026 Huawei Technologies Co., Ltd.
 * All Rights Reserved.
 *
 * SPDX-License-Identifier: Apache-2.0
 *
 *    Licensed under the Apache License, Version 2.0 (the License); you may
 *    not use this file except in compliance with the License. You may obtain
 *    a copy of the License at
 *
 *         http://www.apache.org/licenses/LICENSE-2.0
 *
 *    Unless required by applicable law or agreed to in writing, software
 *    distributed under the License is distributed on an AS IS BASIS, WITHOUT
 *    WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied. See the
 *    License for the specific language governing permissions and limitations
 *    under the License.
 */

/**
 * Makes the A2APlugin hooks available for local development.
 *
 * The published @a2a-js/sdk 1.3.0 does not contain the plugins entry point.
 * When `node_modules/@a2a-js/sdk/dist/plugins` is missing, this script fetches
 * the pinned official commit, builds and packs it in `.cache/`, and installs
 * the tarball over the package's node_modules copy (without saving it to
 * package.json or a lockfile). Repeated runs reuse the installed build or the
 * cached tarball. Nothing is written to the official clone or committed.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const OFFICIAL_REPOSITORY = "https://github.com/a2aproject/a2a-js.git";
const OFFICIAL_COMMIT = "e324a1c57ebedc0eda1d66871883cb9959ed1dc4";
const PACKAGE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CACHE_DIR = join(PACKAGE_DIR, ".cache");
const SOURCE_DIR = join(CACHE_DIR, "a2a-js");
const PACK_DIR = join(CACHE_DIR, "pack");
const TARBALL = join(CACHE_DIR, `a2a-js-sdk-${OFFICIAL_COMMIT.slice(0, 12)}.tgz`);
const PLUGINS_ENTRY = join(PACKAGE_DIR, "node_modules", "@a2a-js", "sdk", "dist", "plugins", "index.js");

function run(command, args, cwd, options = {}) {
  console.log(`> ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, { cwd, stdio: "inherit", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`Command failed (exit ${String(result.status)}): ${command} ${args.join(" ")}`);
  }
}

function npm(args, cwd) {
  // When invoked through an npm script, run npm's JavaScript entry point with
  // the current Node binary. This works on every platform and path shape.
  const execPath = process.env.npm_execpath;
  if (execPath !== undefined && execPath.endsWith(".js")) {
    run(process.execPath, [execPath, ...args], cwd);
  } else {
    run("npm", args, cwd, { shell: process.platform === "win32" });
  }
}

function git(args) {
  run("git", args, SOURCE_DIR);
}

function prepareSource() {
  if (!existsSync(join(SOURCE_DIR, ".git"))) {
    rmSync(SOURCE_DIR, { recursive: true, force: true });
    mkdirSync(SOURCE_DIR, { recursive: true });
    git(["init", "--quiet"]);
    git(["remote", "add", "origin", OFFICIAL_REPOSITORY]);
  }
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: SOURCE_DIR, encoding: "utf8" });
  if (head.status !== 0 || head.stdout.trim() !== OFFICIAL_COMMIT) {
    git(["fetch", "--depth", "1", "origin", OFFICIAL_COMMIT]);
    git(["checkout", "--quiet", "--detach", OFFICIAL_COMMIT]);
  }
  console.log(`Preparing @a2a-js/sdk from official commit ${OFFICIAL_COMMIT}`);
  npm(["ci", "--ignore-scripts", "--no-audit", "--no-fund"], SOURCE_DIR);
  npm(["run", "build"], SOURCE_DIR);
}

function pack() {
  rmSync(PACK_DIR, { recursive: true, force: true });
  mkdirSync(PACK_DIR, { recursive: true });
  npm(["pack", "--pack-destination", PACK_DIR], SOURCE_DIR);
  const archive = readdirSync(PACK_DIR).find((name) => name.endsWith(".tgz"));
  if (archive === undefined) throw new Error(`npm pack did not produce a tarball in ${PACK_DIR}`);
  rmSync(TARBALL, { force: true });
  renameSync(join(PACK_DIR, archive), TARBALL);
  rmSync(PACK_DIR, { recursive: true, force: true });
}

function main() {
  if (existsSync(PLUGINS_ENTRY)) {
    console.log("@a2a-js/sdk/plugins is already available.");
    return;
  }
  mkdirSync(CACHE_DIR, { recursive: true });
  if (!existsSync(TARBALL)) {
    prepareSource();
    pack();
  }
  console.log(`Installing the locally built official SDK from ${TARBALL}`);
  npm(["install", "--no-save", "--no-package-lock", TARBALL], PACKAGE_DIR);
  if (!existsSync(PLUGINS_ENTRY)) {
    throw new Error(
      `@a2a-js/sdk/plugins is still missing after installing ${TARBALL}. ` +
        `The adapter requires an @a2a-js/sdk build that includes the A2APlugin hooks ` +
        `(official commit ${OFFICIAL_COMMIT}).`,
    );
  }
  console.log("A2APlugin hooks are ready.");
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
