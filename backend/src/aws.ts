import fs from 'node:fs';
import path from 'node:path';
import { CodeBuildClient, StartBuildCommand, BatchGetBuildsCommand } from '@aws-sdk/client-codebuild';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { GetSecretValueCommand, PutSecretValueCommand, CreateSecretCommand, DeleteSecretCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { CODEBUILD_PROJECT, INFRA_MODE, RELEASES, WORK_DIR } from './config.js';

// INFRA_MODE=local では、S3・CodeBuild・Secrets Manager の代わりにローカルのフォルダを使う
const region = process.env.AWS_REGION ?? 'ap-northeast-1';
const localSecrets = path.join(WORK_DIR, 'secrets.local.json');

function readLocalSecrets(): Record<string, string> {
  return fs.existsSync(localSecrets) ? JSON.parse(fs.readFileSync(localSecrets, 'utf8')) : {};
}

export async function getSecret(name: string): Promise<string> {
  if (INFRA_MODE !== 'aws') return readLocalSecrets()[name] ?? '';
  const out = await new SecretsManagerClient({ region }).send(new GetSecretValueCommand({ SecretId: name }));
  return out.SecretString ?? '';
}

export async function putSecret(name: string, value: string): Promise<void> {
  if (INFRA_MODE !== 'aws') {
    const all = readLocalSecrets();
    all[name] = value;
    fs.mkdirSync(WORK_DIR, { recursive: true });
    fs.writeFileSync(localSecrets, JSON.stringify(all), { mode: 0o600 });
    return;
  }
  const client = new SecretsManagerClient({ region });
  try {
    await client.send(new PutSecretValueCommand({ SecretId: name, SecretString: value }));
  } catch {
    await client.send(new CreateSecretCommand({ Name: name, SecretString: value }));
  }
}

export async function deleteSecret(name: string): Promise<void> {
  if (INFRA_MODE !== 'aws') {
    const all = readLocalSecrets();
    if (!(name in all)) return;
    delete all[name];
    fs.writeFileSync(localSecrets, JSON.stringify(all), { mode: 0o600 });
    return;
  }
  await new SecretsManagerClient({ region }).send(new DeleteSecretCommand({ SecretId: name, ForceDeleteWithoutRecovery: true }));
}

// 配布版（.exe）を作り、S3 に置く。返すのは置き場のキー
export async function buildRelease(projectId: number, folder: string, version: string, bucket: string, sourceDir: string): Promise<string> {
  const key = `releases/${folder}/${folder}-${version}.exe`;
  if (INFRA_MODE !== 'aws') {
    const file = path.join(RELEASES, key);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `MZ dummy installer ${folder} ${version}\n`);
    return key;
  }
  const cb = new CodeBuildClient({ region });
  const started = await cb.send(new StartBuildCommand({
    projectName: CODEBUILD_PROJECT,
    environmentVariablesOverride: [
      { name: 'PROJECT_ID', value: String(projectId) }, { name: 'SOURCE_DIR', value: sourceDir },
      { name: 'OUTPUT_BUCKET', value: bucket }, { name: 'OUTPUT_KEY', value: key },
    ],
  }));
  const id = started.build?.id;
  for (;;) {
    await new Promise((r) => setTimeout(r, 15_000));
    const b = await cb.send(new BatchGetBuildsCommand({ ids: id ? [id] : [] }));
    const st = b.builds?.[0]?.buildStatus;
    if (st === 'SUCCEEDED') return key;
    if (st && st !== 'IN_PROGRESS') throw new Error(`配布版を作れませんでした（${st}）`);
  }
}

export function localReleaseFile(key: string): string {
  return path.join(RELEASES, key);
}

// 配布版のダウンロードは、S3 の期限付きの URL（15 分）で渡す
export async function downloadUrl(bucket: string, key: string): Promise<string> {
  return getSignedUrl(new S3Client({ region }), new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn: 900 });
}

export async function uploadBackup(file: string, bucket: string): Promise<void> {
  if (INFRA_MODE !== 'aws') return;
  await new S3Client({ region }).send(new PutObjectCommand({ Bucket: bucket, Key: `backup/${path.basename(file)}`, Body: fs.readFileSync(file) }));
}
