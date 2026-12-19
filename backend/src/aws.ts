import fs from 'node:fs';
import path from 'node:path';
import { ECRClient, GetAuthorizationTokenCommand } from '@aws-sdk/client-ecr';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { GetSecretValueCommand, PutSecretValueCommand, CreateSecretCommand, DeleteSecretCommand, SecretsManagerClient } from '@aws-sdk/client-secrets-manager';
import { AWS_REGION, INFRA_MODE, WORK_DIR } from './config.js';

// INFRA_MODE=local では、S3・Secrets Manager の代わりにローカルのフォルダを使う（ECR には push しない）
const localSecrets = path.join(WORK_DIR, 'secrets.local.json');

function readLocalSecrets(): Record<string, string> {
  return fs.existsSync(localSecrets) ? JSON.parse(fs.readFileSync(localSecrets, 'utf8')) : {};
}

export async function getSecret(name: string): Promise<string> {
  if (INFRA_MODE !== 'aws') return readLocalSecrets()[name] ?? '';
  const out = await new SecretsManagerClient({ region: AWS_REGION }).send(new GetSecretValueCommand({ SecretId: name }));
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
  const client = new SecretsManagerClient({ region: AWS_REGION });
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
  await new SecretsManagerClient({ region: AWS_REGION }).send(new DeleteSecretCommand({ SecretId: name, ForceDeleteWithoutRecovery: true }));
}

// B-039 作ったアプリのイメージを ECR に push するための、docker login の利用者名・パスワード（12 時間有効）
export async function ecrLogin(): Promise<{ username: string; password: string }> {
  const out = await new ECRClient({ region: AWS_REGION }).send(new GetAuthorizationTokenCommand({}));
  const token = out.authorizationData?.[0]?.authorizationToken;
  if (!token) throw new Error('ECR のログインのトークンを取れませんでした');
  const [username, password] = Buffer.from(token, 'base64').toString('utf8').split(':');
  return { username, password };
}

export async function uploadBackup(file: string, bucket: string): Promise<void> {
  if (INFRA_MODE !== 'aws') return;
  await new S3Client({ region: AWS_REGION }).send(new PutObjectCommand({ Bucket: bucket, Key: `backup/${path.basename(file)}`, Body: fs.readFileSync(file) }));
}
