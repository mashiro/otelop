// Package graphqlclient builds and sends GraphQL requests for the CLI.
package graphqlclient

import (
	"errors"
	"fmt"
	"io"
	"os"
	"regexp"
	"strconv"
	"strings"
)

var variableName = regexp.MustCompile(`^[_A-Za-z][_0-9A-Za-z]*$`)

// Input hands standard input to at most one consumer: the query or a single
// name=@- variable.
type Input struct {
	stdin io.Reader
	used  bool
}

func NewInput(stdin io.Reader) *Input {
	return &Input{stdin: stdin}
}

// ReadAll returns standard input, and fails when it was already consumed.
func (in *Input) ReadAll() (string, error) {
	if in.used {
		return "", errors.New("standard input can supply only one of the query and a name=@- variable")
	}
	in.used = true
	if in.stdin == nil {
		return "", nil
	}
	data, err := io.ReadAll(in.stdin)
	if err != nil {
		return "", fmt.Errorf("read standard input: %w", err)
	}
	return string(data), nil
}

// Variables builds GraphQL variables from name=value fields. Raw fields stay
// strings. Typed fields turn true, false, null, and integers into JSON values
// and read name=@path from a file or name=@- from standard input, dropping one
// trailing newline. A name[] suffix appends to a list; name[] without a value
// yields an empty list. A list takes its items from raw or typed fields, not
// both, because the order between the two is not known.
func (in *Input) Variables(rawFields, typedFields []string) (map[string]any, error) {
	if len(rawFields)+len(typedFields) == 0 {
		return nil, nil
	}
	variables := map[string]any{}
	for _, field := range rawFields {
		if err := setVariable(variables, field, rawValue); err != nil {
			return nil, err
		}
	}
	rawLists := map[string]bool{}
	for name, value := range variables {
		if _, isList := value.([]any); isList {
			rawLists[name] = true
		}
	}
	for _, field := range typedFields {
		name, _, _ := strings.Cut(field, "=")
		if listName, isList := strings.CutSuffix(name, "[]"); isList && rawLists[listName] {
			return nil, fmt.Errorf("list %q takes items from both -f and -F; use one of them", listName)
		}
		if err := setVariable(variables, field, in.typedValue); err != nil {
			return nil, err
		}
	}
	return variables, nil
}

func setVariable(variables map[string]any, field string, convert func(string) (any, error)) error {
	name, value, hasValue := strings.Cut(field, "=")
	listName, isList := strings.CutSuffix(name, "[]")
	if isList {
		name = listName
	}
	if name == "" || (!hasValue && !isList) {
		return fmt.Errorf("invalid variable %q: want name=value", field)
	}
	if !variableName.MatchString(name) {
		return fmt.Errorf("invalid variable name %q: use the name the query declares, without the $", name)
	}

	existing, exists := variables[name]
	if !isList {
		if exists {
			return fmt.Errorf("variable %q is set more than once", name)
		}
		converted, err := convert(value)
		if err != nil {
			return fmt.Errorf("variable %q: %w", name, err)
		}
		variables[name] = converted
		return nil
	}

	list, ok := existing.([]any)
	if exists && !ok {
		return fmt.Errorf("variable %q is set both as a value and as a list", name)
	}
	if list == nil {
		list = []any{}
	}
	if hasValue {
		converted, err := convert(value)
		if err != nil {
			return fmt.Errorf("variable %q: %w", name, err)
		}
		list = append(list, converted)
	}
	variables[name] = list
	return nil
}

func rawValue(value string) (any, error) {
	return value, nil
}

func (in *Input) typedValue(value string) (any, error) {
	switch value {
	case "true":
		return true, nil
	case "false":
		return false, nil
	case "null":
		return nil, nil
	case "@-":
		text, err := in.ReadAll()
		if err != nil {
			return nil, err
		}
		return trimFinalNewline(text), nil
	}
	if path, ok := strings.CutPrefix(value, "@"); ok {
		if path == "" {
			return nil, errors.New("no file after @: want @path or @-")
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return nil, err
		}
		return trimFinalNewline(string(data)), nil
	}
	// Only the canonical form is a number, so 007 and +5 stay strings.
	if number, err := strconv.ParseInt(value, 10, 64); err == nil && strconv.FormatInt(number, 10) == value {
		return number, nil
	}
	return value, nil
}

func trimFinalNewline(text string) string {
	if trimmed, ok := strings.CutSuffix(text, "\r\n"); ok {
		return trimmed
	}
	return strings.TrimSuffix(text, "\n")
}
