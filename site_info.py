"""Who runs the site, and the pages that must say so.

The details are typed into the server's settings and never into this repository, which is public.
A part of the site that needs a missing detail stays closed until it is there."""
import html
import os
import re

FIELDS = {"operator": "OPERATOR_NAME", "address": "OPERATOR_ADDRESS", "tax": "OPERATOR_TAX",
          "phone": "OPERATOR_PHONE", "contact": "CONTACT_EMAIL"}
_SHOWN = re.compile(r' data-if="(!?)(\w+)"(?: hidden)?')
_BLOCK = re.compile(r"<!--if:(!?)(\w+)-->((?:(?!<!--if:).)*?)<!--/if-->", re.S)  # The innermost ones.


def details() -> dict[str, str]:
    found = {name: " ".join(os.getenv(variable, "").split())[:300] for name, variable in FIELDS.items()}
    if not re.fullmatch(r"[^\s@<>\"]+@[^\s@<>\"]+\.[^\s@<>\"]+", found["contact"]):
        found["contact"] = ""
    return found


def legal_ready() -> bool:
    """The privacy policy and the terms are only worth showing when they name the person behind the site."""
    found = details()
    return bool(found["operator"] and found["contact"])


def sale_ready() -> bool:
    """A buyer must also be able to see where the seller is."""
    return legal_ready() and bool(details()["address"])


def fill(page: str, **values: object) -> str:
    """`<!--if:x-->…<!--/if-->` stays when x is set, `<!--if:!x-->` when it is not. `{{x}}` becomes its text.
    An element with `data-if="x"` is always in the page and only hidden when x is not set."""
    values = {**details(), **values}
    found = 1
    while found:  # From the inside out, so blocks may contain blocks.
        page, found = _BLOCK.subn(lambda m: m[3] if bool(values.get(m[2])) != bool(m[1]) else "", page)
    page = _SHOWN.sub(lambda m: "" if bool(values.get(m[2])) != bool(m[1]) else " hidden", page)
    return re.sub(r"\{\{(\w+)\}\}", lambda m: html.escape(str(values[m[1]])), page)
