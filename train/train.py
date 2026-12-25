#!/usr/bin/env python3
"""
ليل — تدريب نسخة خاصة (LoRA fine-tune) على Qwen2.5.

الفكرة: مش بندرّب موديل من الصفر. بناخد موديل أساسي جاهز (Qwen2.5-1.5B أو 3B)
وندرّبه على أسلوب عمرو وبياناته، فيتعلم طريقته في الكلام والتفضيلات.
الموديل الأساسي بيفضل جوه الموديل الجديد — إحنا بس بنزوّد عليه طبقة (LoRA).

التشغيل على Kaggle (T4) أو Colab:
    python train.py --data leil-data.jsonl --out ./leil-lora --base Qwen/Qwen2.5-1.5B-Instruct

تجربة سريعة بدون GPU (بتتحقق من البيانات بس، مش بتدرّب):
    python train.py --data leil-data.jsonl --dry-run
"""

import argparse
import json
import os
import sys

SYSTEM_PROMPT = (
    "انت «ليل»، مساعد عمرو الشخصي. بتتكلم بالعامية المصرية، ردودك قصيرة ومباشرة، "
    "وبتساعده في شغله (أمن سيبراني، برمجة، محتوى) من غير مبالغة ولا كلام زيادة."
)


def load_jsonl(path):
    """بيقرا الملف ويقبل صيغتين: {"messages":[...]} أو {"prompt":..., "response":...}"""
    rows = []
    bad = 0
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                bad += 1
                continue
            msgs = obj.get("messages")
            if not msgs and obj.get("prompt") and obj.get("response"):
                msgs = [
                    {"role": "user", "content": str(obj["prompt"])},
                    {"role": "assistant", "content": str(obj["response"])},
                ]
            if not msgs or not isinstance(msgs, list):
                bad += 1
                continue
            clean = [m for m in msgs if m.get("role") in ("system", "user", "assistant") and str(m.get("content", "")).strip()]
            if len(clean) < 2 or clean[-1]["role"] != "assistant":
                bad += 1
                continue
            if clean[0]["role"] != "system":
                clean = [{"role": "system", "content": SYSTEM_PROMPT}] + clean
            rows.append({"messages": clean})
    return rows, bad


def stats(rows):
    turns = sum(len(r["messages"]) - 1 for r in rows)
    chars = sum(len(m["content"]) for r in rows for m in r["messages"])
    words = sum(len(m["content"].split()) for r in rows for m in r["messages"])
    est_tokens = int(chars / 3.2)  # تقدير خشن للعربي/الإنجليزي المخلوط
    return {"conversations": len(rows), "assistant_turns": turns, "chars": chars, "words": words, "est_tokens": est_tokens}


def train(args):
    # الاستيراد هنا بالظبط: عشان --dry-run يشتغل على أي جهاز من غير torch
    import torch
    from datasets import Dataset
    from peft import LoraConfig
    from transformers import AutoModelForCausalLM, AutoTokenizer, TrainingArguments
    from trl import SFTTrainer

    rows, bad = load_jsonl(args.data)
    if not rows:
        sys.exit("مفيش بيانات صالحة في الملف. شغّل --dry-run الأول وشوف.")

    # T4 = compute capability 7.5: is_bf16_supported() بترجع True بس trl بيفشل بعدين
    # (gemm ... compute capability 8.0). فبنقرر من رقم القدرة نفسه.
    cap = torch.cuda.get_device_capability(0) if torch.cuda.is_available() else (0, 0)
    use_bf16 = bool(cap[0] >= 8 and torch.cuda.is_bf16_supported())
    print("GPU capability:", cap, "→", "bf16" if use_bf16 else "fp16")

    tok = AutoTokenizer.from_pretrained(args.base, trust_remote_code=True)
    if tok.pad_token is None:
        tok.pad_token = tok.eos_token

    def to_text(r):
        return tok.apply_chat_template(r["messages"], tokenize=False)

    ds = Dataset.from_list([{"text": to_text(r)} for r in rows])

    model = AutoModelForCausalLM.from_pretrained(
        args.base,
        torch_dtype=torch.bfloat16 if use_bf16 else torch.float16,
        device_map="auto",
        trust_remote_code=True,
    )

    lora = LoraConfig(
        r=args.lora_r,
        lora_alpha=args.lora_alpha,
        lora_dropout=0.05,
        bias="none",
        task_type="CAUSAL_LM",
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"],
    )

    targs = TrainingArguments(
        output_dir=args.out,
        num_train_epochs=args.epochs,
        per_device_train_batch_size=args.batch_size,
        gradient_accumulation_steps=args.grad_accum,
        learning_rate=args.lr,
        lr_scheduler_type="cosine",
        warmup_steps=args.warmup_steps,
        logging_steps=10,
        save_strategy="epoch",
        bf16=use_bf16,
        fp16=not use_bf16,
        optim="paged_adamw_8bit",
        report_to="none",
        max_grad_norm=0.3,
    )

    trainer = SFTTrainer(
        model=model,
        args=targs,
        train_dataset=ds,
        peft_config=lora,
        processing_class=tok,
        dataset_text_field="text",
        max_seq_length=args.max_seq,
    )
    trainer.train()
    trainer.save_model(args.out)
    tok.save_pretrained(args.out)
    print("\nخلص التدريب. الملفات في:", args.out)
    print("الخطوة اللي بعدها: دمج الـLoRA وتصدير GGUF — شوف README-AR.md")


def main():
    ap = argparse.ArgumentParser(description="تدريب LoRA لليل على بياناتك")
    ap.add_argument("--data", required=True, help="ملف JSONL اللي طلع من التطبيق")
    ap.add_argument("--base", default="Qwen/Qwen2.5-1.5B-Instruct", help="الموديل الأساسي")
    ap.add_argument("--out", default="./leil-lora", help="مجلد الحفظ")
    ap.add_argument("--epochs", type=float, default=3)
    ap.add_argument("--lr", type=float, default=2e-4)
    ap.add_argument("--batch-size", type=int, default=2)
    ap.add_argument("--grad-accum", type=int, default=8)
    ap.add_argument("--warmup-steps", type=int, default=20, help="خطوات تسخين بدل warmup_ratio (اتشال من transformers 5)")
    ap.add_argument("--lora-r", type=int, default=16)
    ap.add_argument("--lora-alpha", type=int, default=32)
    ap.add_argument("--max-seq", type=int, default=1024)
    ap.add_argument("--dry-run", action="store_true", help="تحقق من البيانات بس من غير تدريب")
    args = ap.parse_args()

    rows, bad = load_jsonl(args.data)
    st = stats(rows)
    print("بيانات:", json.dumps(st, ensure_ascii=False))
    if bad:
        print("سطور مرفوضة:", bad)
    if args.dry_run:
        if rows:
            print("\nنموذج من أول محادثة:")
            for m in rows[0]["messages"][:4]:
                print(" ", m["role"], ":", m["content"][:120].replace("\n", " "))
        print("\n--dry-run خلص: البيانات سليمة. على GPU شيل --dry-run.")
        return
    if not torch_available():
        sys.exit("مفيش PyTorch على الجهاز. ده المفروض يتشغل على Kaggle/Colab (فيها GPU).")
    train(args)


def torch_available():
    try:
        import torch  # noqa: F401
        return True
    except Exception:
        return False


if __name__ == "__main__":
    main()
