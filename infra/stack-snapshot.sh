#!/usr/bin/env bash
# Saves a CloudFormation stack's current template and settings, and restores
# them: how deploy.yml rolls the backend back after a failed smoke test.
#
#   infra/stack-snapshot.sh save    <stack> <directory>
#   infra/stack-snapshot.sh restore <stack> <directory>
#
# The saved template points at the code that was live. Secret (NoEcho)
# parameters can't be read back, so a restore keeps the stack's current ones.
set -euo pipefail
action=${1:?save or restore} stack=${2:?stack name} dir=${3:?directory}

case "$action" in
  save)
    mkdir -p "$dir"
    aws cloudformation get-template --stack-name "$stack" --template-stage Original \
      --query TemplateBody --output text > "$dir/template.yaml"
    aws cloudformation describe-stacks --stack-name "$stack" \
      --query "Stacks[0].Parameters[?ParameterValue!='****'].{ParameterKey:ParameterKey,ParameterValue:ParameterValue}" \
      --output json > "$dir/parameters.json"
    [ -s "$dir/template.yaml" ] || { echo "::error::Could not save the live template of $stack"; exit 1; }
    echo "Saved the live version of $stack"
    ;;
  restore)
    aws cloudformation deploy --stack-name "$stack" \
      --template-file "$dir/template.yaml" \
      --parameter-overrides "file://$dir/parameters.json" \
      --capabilities CAPABILITY_IAM CAPABILITY_AUTO_EXPAND \
      --no-fail-on-empty-changeset
    echo "Restored the previous version of $stack"
    ;;
  *) echo "Unknown action: $action" >&2; exit 2 ;;
esac
